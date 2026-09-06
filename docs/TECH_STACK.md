# Provena OS Technology Stack

**Status:** Approved foundations; provider capabilities and the accepted Slack topology require pre-launch validation<br>
**Last updated:** August 29, 2026

Provena OS is an internal recruiting operations product with Slack as its client surface. The [MVP PRD](./PRD.md) is authoritative. The application begins as a TypeScript modular monolith with typed adapters around every external provider. [Infrastructure Architecture](./INFRASTRUCTURE_ARCHITECTURE.md) defines service boundaries; the executable foundation is specified by [TypeScript Architecture](./TYPESCRIPT_ARCHITECTURE.md), [Supabase Implementation](./SUPABASE_IMPLEMENTATION.md), and the accepted [ADRs](./adr/README.md).

This document records technology and ownership boundaries, not delivery order. Packages and hosted services are added only when the product reaches them.

## Core principle

**Supabase PostgreSQL is the source of truth.** Crust Data, Instantly, HeyReach, Slack, Clay, and AI providers execute or present work; they never own canonical identities, campaigns, pipeline state, messages, decisions, suppression rules, versions, or audit history.

Human approval gates Brain and Strategy use, constraint expansion, outreach publication, client submission, and post-approval introduction. External side effects run asynchronously and idempotently after state is committed.

```mermaid
flowchart LR
    WEB[Next.js internal OS] --> APP[Application and domain layer]
    CALLBACKS[Slack and signed provider callbacks] --> INGRESS[Short-lived ingress]
    INGRESS --> APP
    INPUTS[Granola transcript and JD input] --> APP
    APP --> DB[(Supabase PostgreSQL)]
    APP --> FILES[Supabase Storage]
    DB --> OUTBOX[Transactional outbox]
    OUTBOX --> DISPATCH[Dispatcher on Provena compute]
    DISPATCH --> ORCHESTRATOR[Inngest Cloud orchestration]
    ORCHESTRATOR --> JOBS[Signed handlers on Provena compute]
    JOBS --> APP
    JOBS --> CRUST[Crust Data]
    JOBS --> AI[OpenAI]
    JOBS --> INSTANTLY[Instantly]
    JOBS --> HEYREACH[HeyReach]
    JOBS --> SLACK[Slack]
    JOBS -. threshold-triggered fallback .-> CLAY[Clay]
    CONNECTOR[Optional persistent Railway connector] --> APP
```

Inngest Cloud persists orchestration state and invokes Provena-owned handlers; the handler code executes on our compute. The optional Railway connector exists only if an integration needs a continuous socket, stream, or process that cannot be expressed as bounded Inngest work.

## Selected stack

| Area                    | Technology                                             | Role                                                                                                      |
| ----------------------- | ------------------------------------------------------ | --------------------------------------------------------------------------------------------------------- |
| Language and workspace  | TypeScript, pnpm workspaces                            | Strict, shared contracts across web, jobs, domain code, and provider adapters                             |
| Internal web app        | Next.js App Router, React                              | Operator UI, authenticated mutations, callback endpoints, and server-side validation                      |
| UI                      | Tailwind CSS, shadcn/ui                                | Provena-owned accessible component system                                                                 |
| Product UI utilities    | TanStack Table, React Hook Form, Zod                   | Dense tables, forms, and validation                                                                       |
| Database                | Supabase PostgreSQL                                    | Canonical transactional store, event history, and future reporting source                                 |
| Data access             | Prisma                                                 | Typed server-side queries; Supabase SQL migrations are the sole DDL authority                             |
| Authentication          | Supabase Auth with Google OAuth                        | Google-only sign-in restricted by an application-managed email allowlist                                  |
| Files                   | Private Supabase Storage buckets                       | Transcript and CSV uploads plus durable integration artifacts                                             |
| Workflow orchestration  | Inngest Cloud                                          | Durable steps, retries, schedules, concurrency, event waits, and polling; invokes handlers on our compute |
| Application compute     | Vercel; Railway only when persistent compute is needed | Runs Next.js and bounded Inngest handlers; optionally runs a continuous integration connector             |
| AI                      | OpenAI Responses API with Structured Outputs           | Brain extraction, strategy generation, profile evaluation, classification, and drafts                     |
| Candidate data          | Crust Data                                             | V1 profile search and publish-time person enrichment                                                      |
| Conditional enrichment  | Clay behind an enrichment adapter                      | Optional fallback only if the PRD's measured Crust threshold is missed                                    |
| Email infrastructure    | Instantly                                              | DFY domains and inboxes, warmup, caps, email execution, and webhooks                                      |
| LinkedIn infrastructure | HeyReach                                               | Manual campaigns, CSV exchange, and read-only reply polling                                               |
| Client surface          | Slack Bolt for JavaScript                              | Candidate decisions, required Pass feedback, threads, and notifications                                   |
| Intake input            | Granola transcript paste or upload                     | Human-supplied call transcript with source-line provenance                                                |
| Observability           | Sentry, OpenTelemetry, structured logs                 | Errors, traces, correlation, redaction, workflow progress, and provider health                            |
| Recovery                | Supabase PITR plus AWS S3/SSE-KMS                      | Database point-in-time recovery and an independent logical/Storage backup before live PII                 |
| CI/CD                   | GitHub Actions                                         | Verification, database replay, controlled migrations, release checks, and smoke tests                     |
| Testing                 | Vitest, Testing Library, Playwright, axe-core          | Unit, component, browser-contract, and accessibility-regression coverage                                  |

Next.js handles the internal UI and short application requests. Inngest orchestrates long-running sourcing, AI, enrichment, synchronization, and follow-ups through handlers deployed on Provena compute. Redis and ARQ are deliberately not part of V1: PostgreSQL owns durable intent and Inngest owns workflow orchestration. shadcn/ui is the canonical design system; product components are composed from its primitives.

## Supabase boundary

Supabase combines three responsibilities:

- **PostgreSQL** stores canonical recruiting state, versions, messages, decisions, provider mappings, suppression state, and immutable event history.
- **Auth** supports Google sign-in only. Application services enforce the editable member-email allowlist on every human page and route; Row Level Security adds defense in depth.
- **Storage** uses private buckets and short-lived signed URLs for transcript and CSV uploads or durable raw artifacts. Internal source material is not copied into Slack.

The internal model separates a stable **Person** identity from a role-specific **Candidacy**, which the PRD and UI call a Candidate. This supports company-wide suppression, cross-role 90-day deduplication, and future multi-role history without changing the product language.

Company Brains, Role Brains, Strategies, sourcing inputs, agent configurations, structured outputs, evidence, and human edits are versioned. A sourcing run points to immutable Brain and Strategy versions. Candidate state changes and Feedback Events are append-only, timestamped records; dashboards and future analytics derive from them rather than parallel counters.

The PRD's exact commercial Candidate funnel is one state machine. Enrichment, channel eligibility, sequence, bounce, suppression, and background-job statuses are orthogonal dimensions; they can trigger valid funnel transitions but never add or overload funnel states.

Day-one metric sources retain the authoritative intake timestamp, successful sends, replies, submissions, CPL and client decisions, weekly-target changes, and active CPL interaction intervals. These events preserve role, candidacy, actor, channel, and timestamp context so metrics remain derivable without a V1 analytics UI.

Email, LinkedIn, and Slack-thread content share one normalized message model with channel, direction, external reference, timestamps, and raw provenance. Provider-specific payloads remain at the adapter boundary.

Prisma is server-only. Browser code receives only the Supabase publishable key required for Auth and never connects directly to business tables. Authenticated web requests use the least-privilege `provena_web` role, background handlers use `provena_worker`, and the controlled migration release alone receives the direct owner connection. A persistent connector, if added, receives only its scoped worker and provider credentials. Web and job code may share packages, but provider execution secrets and worker database credentials remain in a separate deployment boundary.

[ADR 0001](./adr/0001-supabase-sql-migrations.md) selects ordered Supabase SQL migrations as the sole DDL history; Prisma is query-only. Supabase server secrets and encrypted provider tokens never reach browsers or provider-controlled tables.

## Provider boundaries

### Crust Data and Clay

Crust Data is the V1 source for profile search and person enrichment. Search pulls a broad 100–500 profile batch, defaulting to 300; enrichment runs only after explicit publication to outreach. Provena stores normalized results, raw provenance, and the observed verified-personal-email hit rate.

Clay is not in the default V1 path. It may be enabled behind the same enrichment adapter only if Crust's verified-personal-email hit rate is below ~70% over the first ~100 published candidates. Enrichment outcomes remain `verified personal email` or `not deliverable` regardless of provider.

The service that performs the required mailbox verification and the exact way personal addresses are distinguished from work addresses remain provider-spike decisions.

### Instantly

Provena owns campaign membership, sequence copy, publication gates, suppression, and message history. Instantly provides DFY domains and inboxes, warmup and safe-to-send state, configurable downward daily caps, scheduled email execution, stop-on-reply behavior, and inbound delivery/reply/bounce events.

Instantly callbacks update Provena through idempotent inbox records; reconciliation polling repairs missed or delayed events. The selected Instantly plan must be verified against the PRD's domain ordering, event, and reply-thread requirements. Per-candidate personalization is not among them: V1-OUT-29 was cut on 2026-09-05, and one body per step serves every member.

### HeyReach

LinkedIn campaigns remain manual in HeyReach. Provena exports LinkedIn-only candidates as HeyReach-formatted CSV and polls replies read-only into the unified Triage message model, matching by LinkedIn URL. Sending replies from Provena is optional and remains pending the week-one endpoint and plan spike; the required fallback is copy-and-paste.

Read-only polling cannot guarantee immediate provider-side suppression. The spike must confirm a reliable stop/remove endpoint; without one, V1 requires a documented manual emergency stop in HeyReach in addition to Provena's immediate internal suppression.

### Intake and JD extraction

Granola is a transcript source, not a required API integration in V1: the CPL pastes or uploads its output. Stored transcript lines provide evidence references for extracted Role Brain items.

JD URLs are fetched synchronously from the web deployable only through the
credentialless, server-only exception in
[ADR 0007](./adr/0007-bounded-web-document-extraction.md). The hardened boundary
allows public HTTPS, enforces redirect and timeout limits, bounds compressed and
decoded bytes plus extracted text, checks content type, pins public DNS results,
parses markup inertly, and returns explicit safe failures. Provena stores the
original URL, extracted text, and provenance; pasted text remains the fallback.

The web-research provider for the one-shot Company Brain is not selected. It sits behind a bounded research adapter and must return source provenance plus the fixed PRD schema.

## Slack client workflow

Slack Bolt for JavaScript supplies the application contracts, middleware, and Web API client behind a tested Fetch-compatible custom Receiver in the Next.js Route Handler; no Express listener runs inside Vercel. [ADR 0004](./adr/0004-slack-connect-topology.md) selects one Provena-workspace app invited to client Slack Connect channels over HTTPS Events API; clients do not install the app and V1 has no Slack OAuth or Socket Mode. A two-workspace compatibility test must validate external-user buttons, modals, thread events, token behavior, and onboarding before pilot launch. The schema remains installation-aware so a fallback is additive if that gate fails.

Candidate cards expose **Approve intro** and **Pass**. Each button opens a synchronous modal using its short-lived `trigger_id`: Approve has an optional note, while Pass feedback cannot be empty. The receiver verifies Slack signatures, acknowledges within three seconds, authorizes the actor for the mapped client channel, and sends a typed, idempotent command to the application. PostgreSQL records the Submission decision, state event, Feedback Event, and audit before an outbox event starts follow-up work.

Slack stores only routing and presentation identifiers. Candidate-card thread replies sync into the normalized message history. Duplicate or stale actions cannot overwrite a decision, and Slack content never becomes the canonical pipeline or learning state.

Production transport is `POST /api/slack/events` on the web Vercel project. If the compatibility gate fails, stop launch and supersede ADR 0004; do not silently introduce Socket Mode or Railway.

## Jobs, callbacks, and consistency

Inngest Cloud orchestrates durable provider workflows and invokes signed handlers deployed on Provena compute. Events carry durable record IDs, correlation metadata, and schema versions—not full candidate profiles, transcripts, messages, or other PII-heavy mutable objects. Handlers reload current authorized state from PostgreSQL before acting. Because Inngest persists step state, step inputs, return values, names, and errors also contain only IDs, non-sensitive control data, or redacted summaries; PII is loaded and consumed inside the step that needs it rather than returned into orchestration state.

A transactional outbox publishes only committed changes. Dispatch happens after the database transaction closes, so no external network call is held inside a business transaction. If an outbox-to-Inngest handoff is lost, its lease expires and the dispatcher or reconciliation job republishes it; idempotent consumers make duplicate delivery safe. An inbox deduplicates external events, idempotency keys make commands and side effects retry-safe, and reconciliation repairs missed callbacks or polling windows. Provider IDs and raw payload provenance are retained beside normalized records.

Interactive Slack, Triage, and operator follow-up workflows use a separate concurrency lane from bulk sourcing and AI evaluation. Provider polling/reconciliation has its own bounded lane. Limits are keyed by the relevant provider, Company, or Role so bulk work cannot starve client-facing actions or exceed provider quotas.

Human-facing pages and application routes require a signed-in, allowlisted Supabase user. Slack interactions, Instantly webhooks, OAuth callbacks, and scheduled provider work are explicit machine-route exceptions: they use provider signatures or scoped credentials, replay protection, rate limits, and no browser session. Short-lived ingress verifies and durably accepts the callback through a narrow web-role command; worker handlers exclusively own asynchronous normalization and provider state changes.

## AI boundary

OpenAI produces schema-validated classifications, evidence, ranking explanations, and grounded drafts. Company Brain, role brief, criteria, evidence, prompt/schema, model configuration, output, and human overrides are versioned. Models recommend; humans authorize search expansion, outreach, submission, and approval.

AI profile evaluation writes criterion matches, misses, scores, tiers, and reasons; fixed code owns tier thresholds. Grounded drafts retain their input references. Unsupported Brain fields stay empty rather than being inferred.

## Operations and deferred capabilities

Vercel hosts the web app and bounded Inngest handlers, Supabase hosts data services, and Inngest Cloud provides the orchestration control plane. Railway is conditional: provision it only if a spike proves a persistent connector is required. The V1 connector is an integration transport, not an additional Inngest handler tier; consider Inngest Connect only after a measured runtime constraint justifies changing that boundary. If Railway is used, its configuration is committed with the current TypeScript Infrastructure as Code format at `.railway/railway.ts`, not the deprecated `railway.json` format.

Logs and traces use Sentry and OpenTelemetry with correlation/causation IDs plus PII and credential redaction. GitHub Actions runs application checks plus full local-Supabase replay, runtime health, database security and drift tests, the neutral workflow canary, and isolated backup-recovery smoke coverage on every pull request and push to `main`. Checked protected staging and production workflows apply the single controlled hosted migration before compatible application deployments. [Environments, Secrets, and Deployment](./ENVIRONMENTS_SECRETS_AND_DEPLOYMENT.md) owns live activation status; [Infrastructure Architecture](./INFRASTRUCTURE_ARCHITECTURE.md) defines health checks, rollback, and recovery.

ATS integrations, calendar detection, automated scheduling, native sending infrastructure, LinkedIn campaign management, analytics dashboards, and Recharts are deferred beyond V1. Their future adapters consume the same canonical records and event log rather than changing the V1 data model.

The unresolved provider decisions are Crust email-verification and personal-address coverage, optional Clay activation, HeyReach reply-send/stop support, Instantly plan capabilities, and the Company Brain web-research provider. Slack topology is accepted but compatibility-gated. Until provider gates pass, the architecture must not encode provider-specific assumptions outside adapters.

## Official references

- [Next.js App Router](https://nextjs.org/docs/app) and [shadcn/ui documentation](https://ui.shadcn.com/docs)
- [Supabase with Next.js](https://supabase.com/docs/guides/getting-started/quickstarts/nextjs) and [database connections](https://supabase.com/docs/guides/database/connecting-to-postgres)
- [Inngest durable execution](https://www.inngest.com/docs/learn/how-functions-are-executed)
- [Railway Infrastructure as Code](https://docs.railway.com/infrastructure-as-code)
- [OpenAI Responses API](https://developers.openai.com/api/reference/resources/responses)
- [Clay developer platform](https://developers.clay.com/)
- [Slack Bolt for JavaScript](https://docs.slack.dev/tools/bolt-js/) and [Slack Connect](https://docs.slack.dev/apis/slack-connect/)
