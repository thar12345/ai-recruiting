# Providers and integrations

Every external system is an adapter behind a port. Postgres stays the source of
truth. Only `apps/workflows` composes provider adapters, with a few narrow
exceptions in web.

## Provider inventory

| Provider and endpoints                      | Data in, effects out                                                                                                                                                                                      | Subsystem                                                                                                                               | Adapter directory (`packages/integrations/src/`) and export subpath                                                                                                                    | Variables                                                                                                                                     | Gate                                                                                                                                                                                                            | Testkit fake                                                                                                     | Fixture strategy                                                                                                                          |
| ------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| Crustdata people search                     | In: profile rows, cursor, total.                                                                                                                                                                          | Sourcing runs, chat preview and estimate.                                                                                               | `crust/professional-search*.ts`, `./crust`                                                                                                                                             | `CRUSTDATA_API_KEY`                                                                                                                           | Key only.                                                                                                                                                                                                       | `FakeSourcingRunSearch`, `FakeSourcingPeoplePreview`                                                             | Synthetic rows shaped after owner-authorized probes (`test/fixtures/crust/`).                                                             |
| Crustdata person enrich                     | In: one profile by LinkedIn URL, with credits used.                                                                                                                                                       | LinkedIn imports.                                                                                                                       | `crust/person-enrich.ts`, `./crust`, composed in `apps/workflows/src/lib/linkedin-profile-enrich.ts`                                                                                   | same                                                                                                                                          | Key only, plus the shared Crust pacing gate and the provider-effect fence.                                                                                                                                      | `FakeCrustPersonEnrich`                                                                                          | Synthetic profiles shaped after the search row.                                                                                           |
| Crustdata company identify and autocomplete | In: company matches, filter vocabulary.                                                                                                                                                                   | Sourcing chat tools.                                                                                                                    | `crust/company-identify.ts`, `crust/search-autocomplete.ts`, `./crust`                                                                                                                 | same                                                                                                                                          | Key only.                                                                                                                                                                                                       | `FakeSourcingResolve`, `FakeSourcingExploreValues`                                                               | Synthetic after free probes.                                                                                                              |
| Crustdata company search and enrich         | In: company facts, headcount, funding.                                                                                                                                                                    | Find companies, company facts.                                                                                                          | `crust/company-cohort-search.ts`, `company-search-by-ids.ts`, `company-enrich.ts`, `./crust`                                                                                           | same                                                                                                                                          | Key only.                                                                                                                                                                                                       | `FakeSourcingFindCompanies`                                                                                      | Synthetic.                                                                                                                                |
| Crustdata contact enrich                    | In: personal email and deliverability. Business emails and phones are discarded.                                                                                                                          | Campaign member enrichment.                                                                                                             | `outreach/crust/`, `./outreach/crust`                                                                                                                                                  | same                                                                                                                                          | `CONTACT_ENRICHMENT_ENABLED=1` and key, plus database admission.                                                                                                                                                | `FakeContactEnrichmentProvider` (shares the pure contract parser)                                                | Documented synthetic base plus one sanitized observed projection.                                                                         |
| Crustdata account                           | In: capability grants, credit balance.                                                                                                                                                                    | Publication enrichment discovery.                                                                                                       | `crust/account*.ts`, `outreach/crust/account*.ts`, `./crust/account-contract`                                                                                                          | same                                                                                                                                          | Key only, behind a shared probe lease.                                                                                                                                                                          | `FakeCrustCapabilityDiscovery`                                                                                   | None.                                                                                                                                     |
| Exa people and company search               | In: person entities with work and education history, company entities, cost, request id.                                                                                                                  | Sourcing runs (scan pages and company facts), the sourcing chat's and the agent chat's company lookup.                                  | `exa/`, `./exa`, `./exa/contract`, composed in `apps/workflows/src/lib/exa-sourcing-search.ts`                                                                                         | `EXA_API_KEY`                                                                                                                                 | Key only.                                                                                                                                                                                                       | `FakeExaPeopleSearch`, `FakeExaCompanySearch` (share the pure contract parser)                                   | Synthetic rows shaped after planning probes (`test/fixtures/exa/`).                                                                       |
| Instantly                                   | Out: campaigns, sequences, leads, webhook registration, replies, done-for-you orders, account config, Google OAuth initialization and account deletion. In: accounts, warm-up, plan, jobs, email history. | Sending, Triage reply send.                                                                                                             | `outreach/instantly/`, `./outreach/instantly`                                                                                                                                          | `INSTANTLY_API_KEY`, `INSTANTLY_WEBHOOK_SECRET` (set together)                                                                                | `INSTANTLY_PROVIDER_EXECUTION_ENABLED=1` plus narrower gates. See [outreach-and-sending.md](outreach-and-sending.md).                                                                                           | `FakeSendingInfrastructureProvider`, `FakeOutreachSendProvider`, `FakeReplySyncProvider`, `FakeSendingReplyPort` | Files in `test/fixtures/instantly/`. Documented ones are marked, the rest are sanitized and checked by `test/instantly-fixtures.test.ts`. |
| HeyReach Account Login                      | Out: account login, verification PIN and reconnect. In: account status and normalized sender identity.                                                                                                    | Hiring-manager LinkedIn connection.                                                                                                     | `heyreach/connection.ts`, `./heyreach/connection`, web login and workflows health composition                                                                                          | `HEYREACH_API_KEY`, `HEYREACH_WORKSPACE_ID`                                                                                                   | Login mutations need `HEYREACH_CONNECTION_ENABLED=1`, key and matching trusted workspace. Status reads need key and workspace.                                                                                  | Injected transport.                                                                                              | Synthetic login/status payloads.                                                                                                          |
| HeyReach inactive campaigns                 | Out: empty lists, draft campaigns, sequence, settings and calendar configuration. In: exact resource and graph readback.                                                                                  | LinkedIn inactive preparation.                                                                                                          | `heyreach/campaigns.ts`, `./heyreach/campaigns`, workflows-only                                                                                                                        | `HEYREACH_API_KEY`, `HEYREACH_WORKSPACE_ID`                                                                                                   | `HEYREACH_PREPARATION_ENABLED=1` with scoped key and trusted workspace                                                                                                                                          | Injected transport.                                                                                              | Synthetic draft, list and graph responses.                                                                                                |
| HeyReach delivery                           | Out: one-lead import, campaign Start/Pause and per-lead Stop. In: campaign, sequence, list-lead and scoped campaign-lead readback.                                                                        | LinkedIn remote controls (Pause, Stop and readback only). See [linkedin-remote-controls.md](linkedin-remote-controls.md).               | `heyreach/delivery.ts`, `./heyreach/delivery`, workflows-only, composed in `apps/workflows/src/lib/heyreach-controls.ts`                                                               | `HEYREACH_API_KEY`, `HEYREACH_WORKSPACE_ID`                                                                                                   | Controls need `HEYREACH_CONTROLS_ENABLED=1` with key and workspace. Positive import, Start and delivery readback need `HEYREACH_DELIVERY_ENABLED=1`, composed in `apps/workflows/src/lib/heyreach-delivery.ts`. | `FakeHeyReachDelivery`                                                                                           | Synthetic scoped receipts and incomplete lead pages.                                                                                      |
| HeyReach inbox                              | In: scoped conversation discovery and exact thread history.                                                                                                                                               | Managed LinkedIn history.                                                                                                               | `heyreach/inbox.ts`, `./heyreach/inbox`, workflows-only                                                                                                                                | `HEYREACH_API_KEY`, `HEYREACH_WORKSPACE_ID`                                                                                                   | `HEYREACH_INBOX_ENABLED=1` with scoped key and trusted workspace                                                                                                                                                | `FakeHeyReachInbox`                                                                                              | Synthetic conversations, stable message identities and incomplete history.                                                                |
| OpenAI Responses                            | Out: prompts, transcripts, profiles, replies. In: structured JSON, token usage.                                                                                                                           | All AI capabilities. See [ai-platform.md](ai-platform.md).                                                                              | `role-brain/`, `company-brain/`, `campaign-copy/`, `sourcing-chat/`, `sourcing-judgement/`, `triage/`, each with an `openai` subpath; `agent-chat/` with an `ai-sdk` subpath, web only | `OPENAI_API_KEY`                                                                                                                              | Key. Triage also needs `TRIAGE_CLASSIFIER_ENABLED=1`.                                                                                                                                                           | One fake per port, such as `FakeSourcingChatAgent`, `FakeReplyClassifier`, `FakeAgentModel`                      | Synthetic evaluation corpora in `test/fixtures/`.                                                                                         |
| Slack Web API, events, interactions         | In: signed events and interactions. Out: channel, invite, message and modal calls.                                                                                                                        | Client approval. See [slack-client-approval.md](slack-client-approval.md). Internal interested-reply alert. See [triage.md](triage.md). | `slack/{ingress,interactive,execution,compose}`, matching subpaths                                                                                                                     | `SLACK_SIGNING_SECRET`, `SLACK_BOT_TOKEN`, `SLACK_CORE_MEMBER_USER_IDS`, `SLACK_INTERESTED_REPLY_CHANNEL_ID`                                  | `SLACK_CLIENT_APPROVAL_ENABLED=1` plus secrets. The interested-reply alert needs only `SLACK_BOT_TOKEN` and `SLACK_INTERESTED_REPLY_CHANNEL_ID`.                                                                | `createFakeSlackPort` in `packages/application/src/slack-fakes.ts`                                               | Synthetic payloads.                                                                                                                       |
| Google sign-in                              | Sign-in through Supabase Auth OAuth.                                                                                                                                                                      | Auth.                                                                                                                                   | `supabase/config.toml` `[auth.external.google]`, no adapter                                                                                                                            | `SUPABASE_AUTH_EXTERNAL_GOOGLE_CLIENT_ID`, `SUPABASE_AUTH_EXTERNAL_GOOGLE_CLIENT_SECRET` (local Supabase)                                     | None.                                                                                                                                                                                                           | Tests create synthetic users.                                                                                    | None.                                                                                                                                     |
| Public HTTPS fetch                          | In: job description text from a user URL, or from Notion's public page endpoint. Credentialless.                                                                                                          | Role intake and the agent's `roles_create_draft`.                                                                                       | `jd-extraction/`, `./jd-extraction`, composed only in `apps/web/src/server/job-description-resolver.ts`                                                                                | none                                                                                                                                          | Always on.                                                                                                                                                                                                      | Injected transport in unit tests.                                                                                | Synthetic.                                                                                                                                |
| Supabase Storage                            | Transcript uploads; retained historical CSV objects.                                                                                                                                                      | Role Brain intake. Historical outreach export access is revoked.                                                                        | `apps/web/src/server/role-brain-transcript-storage.ts`                                                                                                                                 | Supabase session client                                                                                                                       | None.                                                                                                                                                                                                           | None.                                                                                                            | None.                                                                                                                                     |
| AWS S3 and KMS                              | Out: encrypted production backups.                                                                                                                                                                        | Backup tooling.                                                                                                                         | `infrastructure/aws/`, `packages/config/src/internal/backup-env.ts`                                                                                                                    | `AWS_BACKUP_BUCKET`, `AWS_BACKUP_KMS_KEY_ARN`, `AWS_BACKUP_ROLE_ARN`, `AWS_RESTORE_ROLE_ARN`, `AWS_REGION`, `BACKUP_DATABASE_URL`             | Protected GitHub workflows.                                                                                                                                                                                     | None.                                                                                                            | None.                                                                                                                                     |
| Sentry and OTLP                             | Out: errors and traces.                                                                                                                                                                                   | Both apps.                                                                                                                              | `packages/observability/src/sentry.ts`                                                                                                                                                 | `SENTRY_DSN`, `NEXT_PUBLIC_SENTRY_DSN`, `OTEL_EXPORTER_OTLP_TRACES_ENDPOINT`, `OTEL_EXPORTER_OTLP_HEADERS`                                    | Empty disables.                                                                                                                                                                                                 | None.                                                                                                            | None.                                                                                                                                     |
| Inngest                                     | Durable functions and events.                                                                                                                                                                             | Workflows runtime.                                                                                                                      | `apps/workflows/src/inngest/client.ts`                                                                                                                                                 | `INNGEST_EVENT_KEY`, `INNGEST_SIGNING_KEY`, `INNGEST_SIGNING_KEY_FALLBACK`, `INNGEST_DEV`, `INNGEST_BASE_URL`; release-only `INNGEST_API_KEY` | None.                                                                                                                                                                                                           | `RecordingEventPublisher`, `InMemoryOutbox`                                                                      | None.                                                                                                                                     |

Rate and credit handling in code:

- Crust: `x-credits-used` becomes milli-credits and `x-ratelimit-*` becomes a
  cooldown (`packages/integrations/src/crust/metadata.ts`). Database gates
  `app.sourcing_endpoint_call_gates`, `app.crust_token_rate_gate` and
  `app.enrichment_call_gate` pace calls. A body size cap applies.
- Exa: `costDollars.total` becomes `costMicroUsd`, `requestId` is kept when it
  is a safe token, and a 429 `Retry-After` in whole seconds becomes
  `retryAfterMs` with no jitter (`packages/integrations/src/exa/contract.ts`).
  A body size cap applies. Exa documents no idempotency key, so a lost response
  after dispatch is `ambiguous`. The adapter reports spend and holds no cap; the
  scan holds the dollar cap and the pacing gate (see
  [sourcing-runs.md](sourcing-runs.md)). A 429 on a people search settles the
  page `provider_rate_limited` and records a cooldown, held for at most an hour
  though the adapter reads up to a day.
- Instantly: `Retry-After` parsing in `outreach/instantly/retry-after.ts` and a
  status taxonomy in `outreach/execution.ts`. A paid order's 408, 5xx or malformed
  answer becomes `provider_mutation_unconfirmed`.
- OpenAI: no SDK retries, a per-call timeout, `store: false`.
- Slack: 429 becomes `ratelimited` plus the retry delay
  (`packages/integrations/src/slack/execution/call.ts`).

## Port and adapter architecture

- Google mailbox connection uses `MailboxOAuthPort` in
  `packages/application/src/mailbox-oauth-port.ts`.
  `createInstantlyMailboxOAuth` is exported from the existing
  `@provena/integrations/outreach/instantly` subpath.
  `FakeMailboxOAuth` scripts responses and never assumes connection success.
  `apps/workflows/src/lib/client-mailboxes.ts` composes OAuth and disconnect
  adapters for the durable connection worker, with the key and execution gate.
  Scoped acceptance disables this composition.

- Ports are TypeScript types in `packages/application/src/`. Provider-facing ports
  include `sending-infrastructure-port.ts`, `sending-campaign-port.ts`,
  `outreach-ports.ts`, `contact-enrichment-port.ts`, `crust-capabilities.ts`,
  `slack-port.ts`, `sourcing-run-search-port.ts`, `sourcing-resolve-port.ts`,
  `sourcing-explore-values-port.ts`, `sourcing-find-companies-port.ts` and
  `sourcing-people-preview-port.ts` and `sourcing-company-lookup-port.ts`. Extractor and drafter ports sit in their
  feature modules. The application layer also owns the `unavailable*` constants for
  several ports.
- Adapters implement those ports. The package reads no configuration. The key,
  `fetchApi`, clock, randomness and telemetry sink are injected. Every adapter entry
  starts with `import "server-only"`.
- Composition is in `apps/workflows/src/app/api/inngest/route.ts` (`createHandlers`),
  which picks real or unavailable adapters from `WorkflowsConfig` through helpers in
  `apps/workflows/src/lib/`. The web composes only `slack/ingress`,
  `slack/interactive`, `campaign-copy/ingress` (a sanitizer with no network access),
  `jd-extraction`, `slack/image-check` and `heyreach/connection`. HeyReach login
  composition is restricted to `apps/web/src/server/heyreach-connection.ts`.
  Read-only account health is composed in
  `apps/workflows/src/lib/heyreach-account-health.ts`.
- OpenAI three-export pattern: `createOpenAI<X>FromSender(sender)` over a narrow
  `create` sender, `createOpenAI<X>(apiKey)` wrapping the SDK, and
  `unavailable<X>`. Variations: Crust factories return their unavailable value for
  a blank key. Instantly composition returns undefined or a gated variant when
  disabled, and `unavailableSendingReply` refuses with `provider_unauthorized`.
  Slack uses `unavailableSlackPort`, which returns `provider_not_configured`.
- `HeyReachDeliveryPort` is separate from inactive campaign preparation. Its
  contract is `packages/application/src/heyreach-delivery-port.ts`. Each method
  performs at most one HTTP request; callers own durable read admission and
  separately fenced mutations. Campaign and lead reads require exact requested
  scope. Missing rows, generic activity times and incomplete pending-invitation
  coverage supply no absence, sent-time or acceptance-time proof.
- Import restrictions: `packages/integrations` has no root export, and
  `scripts/architecture/verify-boundaries.ts` asserts the reviewed `exports` map.
  `application`, `contracts` and `database` may not import `integrations`.
  `integrations` may not import `config`, `database`, `observability`, `testkit`,
  `next` or `react`. Rules are in `eslint.config.mjs` and
  `dependency-cruiser.config.mjs`. A new adapter follows the
  `adding-a-provider-adapter` skill.

## Boundary validation

- The mailbox OAuth adapter bounds response size and duration, accepts only
  Google authorization destinations, and projects closed status variants.
  Its parser is `packages/integrations/src/outreach/instantly/oauth-response.ts`.
  Names, provider prose, session identifiers and authorization URLs never enter
  telemetry. A disabled adapter or missing key refuses before dispatch.

- Crust: each adapter owns closed Zod request and response schemas. The transport
  reads JSON with fatal UTF-8 decoding, a byte limit and a deadline
  (`crust/http.ts`) and refuses non-JSON. Results are outcome unions: `failed`
  with a closed error code, or `ambiguous` after dispatch. Search profile rows stay
  opaque until the application normalizer accepts or quarantines each row into
  `app.sourcing_search_quarantines`. A checksum over canonical JSON is kept per
  receipt. A contact response must match the requested LinkedIn URL exactly.
- Instantly: `parseResponse(schema, body)` in `outreach/instantly/client.ts` turns
  a mismatch into non-retryable `provider_response_malformed`. Unknown enum values
  are counted, not trusted.
- OpenAI: strict `json_schema` output from the pinned prompt version. The adapter
  checks refusal, incomplete status and `response.error`. The use case validates
  against `@provena/contracts` schemas.
- Slack: every Web API method is parsed against its contract. Ingress checks body
  bound, signature and parse in that order.
- Instantly webhooks: secret, connection, body bound, UTF-8, schema, then mailbox
  and historical-recipient privacy admission before storage with a hash and
  dedupe key. `process-webhook-inbox.ts` parses again and
  dead-letters mismatches.
- JD extraction: URL policy, DNS-pinned destination policy, bounded decompression,
  and zod-validated Notion block records (`jd-extraction/notion.ts`).
- Slack image check: `packages/integrations/src/slack/image-check/index.ts` reads
  the status and type over the JD extraction transport, pinned to a public address.
  For a missing or generic binary type, it retains at most eight bytes to recognize
  PNG, JPEG or GIF signatures. It returns `accepted`, `refused` or `unverified`;
  an interrupted read is unverified, and Slack's independent fetch can still fail.
- Environment: Zod schemas in `packages/config/src/internal/runtime-env.ts`. Gates
  accept the exact literal `1`. Placeholder secrets are rejected outside local.

## Side-effect safety

- Mailbox configuration uses persisted origin: client-connected accounts receive
  a 75-email daily cap and disabled slow ramp, with no name, signature or warm-up
  changes. Provisioned accounts retain their 150-email configuration and warm-up.
  `packages/application/src/sync-sending-infrastructure.ts` keeps configuration
  behind durable effects and verifies ambiguous outcomes through readback.
  Client account health reads do not depend on warm-up analytics.

- Mailbox OAuth initialization and status consumption require durable admission
  from the caller. Instantly consumes a terminal status on its first read, so
  the port requires one owner and private persistence before exposing success.
  The adapter makes one attempt; a missing consumed status, malformed response,
  transport failure or server failure remains ambiguous. Connection success
  does not authorize sending or replace expected-address and health checks.
  Private session rows fence each attempt and clear authorization state at
  settlement. Uncertain access is retained for explicit Member remediation;
  rejection never triggers blind deletion of a possibly preexisting account.
  Disconnect first fences the local inbox and refuses outstanding send work.
  Its exact-account deletion treats a provider 404 as already disconnected.
  A claimed operation requires its exact connected, unrevoked global connection
  and a persisted workspace UUID. Missing binding rejects work before provider
  calls. Before initialization, status consumption or deletion, the adapter reads
  the current workspace with the same credential and requires that UUID to match.
  Unreadable, malformed or mismatched identity cannot authorize the operation.
  The checks are in `packages/integrations/src/outreach/instantly/oauth.ts`.

- HeyReach imports explicitly disable finished-campaign and paused-campaign
  resume. Start, Pause, Stop and import responses are acknowledgments, not actual
  contact, acceptance or cancellation of in-flight work. The delivery adapter
  makes no automatic retry and exposes malformed post-dispatch responses as
  ambiguous. Preparation and inbox gates compose no delivery path.
- Remote LinkedIn controls compose only the delivery adapter's Stop, Pause,
  campaign read and campaign-lead page read in
  `apps/workflows/src/lib/heyreach-controls.ts`. They call
  `campaign/StopLeadInCampaign`, `campaign/Pause`, `campaign/GetById` and
  `campaign/GetLeadsFromCampaign`. Import, Start and settings calls are not
  reachable from that composition. A `PAUSED` or `Paused` readback is not
  cancellation proof. See [linkedin-remote-controls.md](linkedin-remote-controls.md).
- `executeProviderEffect` claims, performs outside any transaction, then
  completes, fails or releases. See [background-jobs.md](background-jobs.md).
- Timeout means ambiguous. `callProviderWithDeadline` turns an abort or an
  unrecognized throw into `ambiguous`. Crust transports treat any post-dispatch
  transport failure as ambiguous.
- Retry classification: `classifyProviderHttpStatus` in `outreach/execution.ts`,
  `openai-provider-failure.ts`, and `crustProfessionalSearchHttpFailure`, which maps
  credit and entitlement failures to non-retryable codes.
- Paid calls are never repeated blindly. An Instantly paid order with an
  unconfirmed result is not re-placed before reconciliation. A lost Crust contact
  response is treated as possible spend. Errors carry codes only, never bodies,
  headers or URLs.
- Reconciliation workers: `reconcile-provider-v1`, `reconcile-sending-v1`, the
  sending day control recovery and the scoped stop recovery.

## Credentials

- Hosted secrets live in GitHub environment secrets and gates in GitHub variables.
  The deploy workflows pass an allowlist to Vercel at deploy time. Instantly secrets
  are forwarded only when the Instantly gate is `1`. Slack secrets only when the
  Slack gate is `1`, except that workflows also receives `SLACK_BOT_TOKEN` when
  `SLACK_INTERESTED_REPLY_CHANNEL_ID` is set. Release-only values never enter a
  runtime.
- Web holds `SLACK_SIGNING_SECRET`, `SLACK_BOT_TOKEN`, `OPENAI_API_KEY` (the agent
  chat turn only), `INNGEST_EVENT_KEY`, `DATABASE_URL`, the service tokens and the
  Supabase publishable key. Crust, Exa, Instantly, the Inngest signing keys and
  `SLACK_CORE_MEMBER_USER_IDS` and `SLACK_INTERESTED_REPLY_CHANNEL_ID` are workflows only. Lists: `WEB_SERVER_RUNTIME_ENVIRONMENT_NAMES` and
  `WORKFLOWS_RUNTIME_ENVIRONMENT_NAMES` in `packages/config/src/internal/runtime-env.ts`.
- Inactive HeyReach resources use the independent workflows-only gate
  `HEYREACH_PREPARATION_ENABLED`. Account login enablement alone does not select
  the campaign adapter. Exact readback and unresolved-outcome handling are in
  [linkedin-outreach.md](linkedin-outreach.md).
- Scoped HeyReach inbox reads use the independent workflows-only gate
  `HEYREACH_INBOX_ENABLED`. Redaction continues with this gate off. Managed
  history boundaries and retained observations are in [linkedin-inbox.md](linkedin-inbox.md).
- Remote LinkedIn Pause and Stop use the independent workflows-only gate
  `HEYREACH_CONTROLS_ENABLED`. It is off unless set to `1` and needs no
  preparation or sending gate. With it off the control worker claims nothing.
- Positive LinkedIn import, Start and delivery readback use the independent
  workflows-only gate `HEYREACH_DELIVERY_ENABLED`. With it off both delivery
  workers return `disabled` without claiming. Operator authority and budgets
  are in [linkedin-delivery-authority.md](linkedin-delivery-authority.md).
- Both runtimes accept `HEYREACH_API_KEY`, `HEYREACH_WORKSPACE_ID` and
  `HEYREACH_CONNECTION_ENABLED`. The web adapter is restricted to one server
  composition module. The provider key stays server-only. The deployment
  projection retains the key with the gate off so scoped readback remains usable.
- Provider-free policy: `packages/config/src/provider-free-test.ts` classifies
  every workflows variable as `blank` or `preserve` and throws at import if one is
  unclassified. Builds, Playwright and the workflow runtime check apply it. See
  [testing-and-quality-gates.md](testing-and-quality-gates.md).
- Cloud agent sessions pass the environment's provider credentials through.
  `scripts/claude-cloud/session-start.sh` forces
  `INSTANTLY_PROVIDER_EXECUTION_ENABLED`, `TRIAGE_REPLY_SEND_ENABLED` and
  `SLACK_CLIENT_APPROVAL_ENABLED` off.
- Local `.env.example` leaves every provider key blank. Manual paid probes use
  `scripts/providers/crustdata-probe.ts` and need separate authorization. That
  probe reads the Crustdata key through `@provena/config/crust-probe`; the local
  canary and eval recorder read the Exa key through
  `@provena/config/exa-probe`. Each reads the process environment and never
  prints the key.

## Data residency of provider data

- `app.provider_connections` requires a Member creator except for global
  connections and revoked Instantly workspace archives. An archive without a
  creator must have a revocation timestamp, no Company, and a workspace scope
  key exactly matching the UUID string in `config_json.workspace_id`. This
  preserves system-created provenance without inventing a Member creator.
  The constraint is in
  `supabase/migrations/20261116101200_archive_system_instantly_connection_provenance.sql`.
- Sourcing: `app.sourcing_search_receipts` and `sourcing_search_receipt_rows` hold
  restricted normalized receipts. Provider cursors are kept privately and never
  followed automatically. Profiles go to `person_profile_snapshots`,
  `sourcing_search_profile_references` and `sourcing_search_quarantines`. Exa
  scan rows are suppression-checked before storage: a suppressed person leaves
  no row, only a count, and quarantines keep reason counts, not values. Company
  data goes to `company_facts`, `company_headcount_history` and
  `company_funding_rounds`. Snapshots referenced only by hidden results are
  redacted after a retention window.
- Enrichment: `enrichment_work_items`, `enrichment_attempts`, `enrichment_call_gate`.
  Only personal-email observations are kept. A safe request id is retained as
  `privateRequestId`.
- Client-connected mailbox mail requires immutable outreach recipient ownership
  predating the message. Unknown recipients and pre-outreach mail create no
  webhook payload, dedupe key, outbox event, sending observation or message.
  Unrelated correspondence with a previously contacted person can still pass
  this boundary; campaign or thread hints cannot reliably distinguish it.
  Current Role assignment cannot admit mail. This local boundary does not narrow
  the Gmail access granted to Instantly or change workspace Unibox settings.
  Outbound history uses the same admission before retaining recipient metadata;
  ignored history advances the cursor without incrementing persisted rows.
  Mailbox-less stop and lead-completion controls require an exact provisioned
  campaign and retain only validated control fields.
- Client LinkedIn connection stores hashed capability tokens, expected profile,
  sender identity and sanitized attempt outcomes. The private form submits
  passwords and verification PINs to a synchronous server action. That action
  admits a durable attempt before exchanging them with the provider. The parsed
  connection outcome enters PostgreSQL.
  Account-health observations remain inside the reconciliation step, which
  returns counts. Lost mutation outcomes remain unknown until positive readback.
- Managed LinkedIn inbox observations retain strictly post-outreach content.
  Raw normalized payloads expire thirty days after first receipt. Stable hashes
  and identities remain after irreversible redaction. Earlier personal content
  and exact-boundary content never enter observation storage.
- Webhooks: admitted `webhook_inbox.payload_json` is redacted after retention.
  Dedupe keys expire.
- AI: `store: false` on every call. Runs, prompts and sources are persisted. Intake
  transcripts live in `intake_transcripts`, `transcript_lines` and the private
  Storage bucket.
- Rules: events carry ids only, telemetry carries no bodies, Sentry scrubs events,
  fixtures are synthetic or sanitized and guarded by
  `packages/testkit/src/personal-data-canary.ts`.

## Known gaps

- HeyReach delivery has no positive runtime composition or application dispatch
  command. Only the negative-control subset is composed. The port supplies no approval, calendar, shared-capacity, pending-invitation,
  reply-readiness or stop-protection admission.
- Mailbox health sync does not initialize the connection's workspace binding.
  Authenticated webhook intake or the protected scoped-adoption operator door
  supplies it; an unbound connection cannot initialize mailbox OAuth.
- The employer facts factory in `packages/integrations/src/crust/` is exported
  and composed nowhere.
- Crust sourcing has no execution flag beyond the key.
- The Slack fake lives in `packages/application/src/slack-fakes.ts`, not in the
  testkit.
- `A5_RANKED_ROUTE_ENABLED` is named in a Crust options comment and has no
  environment wiring.
