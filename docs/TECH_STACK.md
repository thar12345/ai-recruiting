# Provena OS Technology Stack

**Status:** Approved foundations; provider capabilities and Slack topology still require V1 spikes<br>
**Last updated:** August 27, 2026

Provena OS is an internal recruiting operations product with Slack as its client surface. The [MVP PRD](./PRD.md) is authoritative. The application begins as a TypeScript modular monolith with typed adapters around every external provider.

This document records technology and ownership boundaries, not delivery order. Packages and hosted services are added only when the product reaches them.

## Core principle

**Supabase PostgreSQL is the source of truth.** Crust Data, Instantly, HeyReach, Slack, Clay, and AI providers execute or present work; they never own canonical identities, campaigns, pipeline state, messages, decisions, suppression rules, versions, or audit history.

Human approval gates Brain and Strategy use, constraint expansion, outreach publication, client submission, and post-approval introduction. External side effects run asynchronously and idempotently after state is committed.

```mermaid
flowchart LR
    WEB[Next.js internal OS] --> APP[Application and domain layer]
    SLACK[Slack Bolt app] --> APP
    CALLBACKS[Signed provider callbacks] --> APP
    INPUTS[Granola transcript and JD input] --> APP
    APP --> DB[(Supabase PostgreSQL)]
    APP --> FILES[Supabase Storage]
    DB --> OUTBOX[Transactional outbox]
    OUTBOX --> JOBS[Inngest]
    JOBS --> CRUST[Crust Data]
    JOBS --> AI[OpenAI]
    JOBS --> INSTANTLY[Instantly]
    JOBS --> HEYREACH[HeyReach]
    JOBS --> SLACK
    JOBS -. threshold-triggered fallback .-> CLAY[Clay]
```

## Selected stack

| Area                    | Technology                                            | Role                                                                                                             |
| ----------------------- | ----------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| Language and workspace  | TypeScript, pnpm workspaces                           | Strict, shared contracts across web, jobs, domain code, and provider adapters                                    |
| Internal web app        | Next.js App Router, React                             | Operator UI, authenticated mutations, callback endpoints, and server-side validation                             |
| UI                      | Tailwind CSS, shadcn/ui                               | Provena-owned accessible component system                                                                        |
| Product UI utilities    | TanStack Table, React Hook Form, Zod                  | Dense tables, forms, and validation                                                                              |
| Database                | Supabase PostgreSQL                                   | Canonical transactional store, event history, and future reporting source                                        |
| Data access             | Prisma                                                | Typed server-side queries; one checked-in migration authority selected by the database-architecture replay spike |
| Authentication          | Supabase Auth with Google OAuth                       | Google-only sign-in restricted by an application-managed email allowlist                                         |
| Files                   | Private Supabase Storage buckets                      | Transcript and CSV uploads plus durable integration artifacts                                                    |
| Background jobs         | Inngest                                               | Durable steps, retries, schedules, concurrency, event waits, and polling                                         |
| AI                      | OpenAI Responses API with Structured Outputs          | Brain extraction, strategy generation, profile evaluation, classification, and drafts                            |
| Candidate data          | Crust Data                                            | V1 profile search and publish-time person enrichment                                                             |
| Conditional enrichment  | Clay behind an enrichment adapter                     | Optional fallback only if the PRD's measured Crust threshold is missed                                           |
| Email infrastructure    | Instantly                                             | DFY domains and inboxes, warmup, caps, email execution, and webhooks                                             |
| LinkedIn infrastructure | HeyReach                                              | Manual campaigns, CSV exchange, and read-only reply polling                                                      |
| Client surface          | Slack Bolt for JavaScript                             | Candidate decisions, required Pass feedback, threads, and notifications                                          |
| Intake input            | Granola transcript paste or upload                    | Human-supplied call transcript with source-line provenance                                                       |
| Operations              | Vercel, Render, Sentry, OpenTelemetry, GitHub Actions | Hosting, long-lived integration processes, observability, and CI/CD                                              |
| Testing                 | Vitest, Testing Library, Playwright, axe-core         | Unit, component, browser-contract, and accessibility-regression coverage                                         |

Next.js handles the internal UI and short application requests. Inngest handles long-running sourcing, AI, enrichment, synchronization, and follow-ups. shadcn/ui is the canonical design system; product components are composed from its primitives.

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

Prisma is server-only. Runtime traffic uses least-privilege pooled database roles and migrations use a direct owner connection. [Database Architecture](./DATABASE_ARCHITECTURE.md) defines the clean-replay gate that selects either Prisma Migrate or Supabase SQL migrations as the sole DDL history; the two are never run in parallel. Supabase server secrets and encrypted provider tokens never reach browsers or provider-controlled tables.

## Provider boundaries

### Crust Data and Clay

Crust Data is the V1 source for profile search and person enrichment. Search pulls a broad 100–500 profile batch, defaulting to 300; enrichment runs only after explicit publication to outreach. Provena stores normalized results, raw provenance, and the observed verified-personal-email hit rate.

Clay is not in the default V1 path. It may be enabled behind the same enrichment adapter only if Crust's verified-personal-email hit rate is below ~70% over the first ~100 published candidates. Enrichment outcomes remain `verified personal email` or `not deliverable` regardless of provider.

The service that performs the required mailbox verification and the exact way personal addresses are distinguished from work addresses remain provider-spike decisions.

### Instantly

Provena owns campaign membership, sequence copy, personalization inputs, publication gates, suppression, and message history. Instantly provides DFY domains and inboxes, warmup and safe-to-send state, configurable downward daily caps, scheduled email execution, stop-on-reply behavior, and inbound delivery/reply/bounce events.

Instantly callbacks update Provena through idempotent inbox records; reconciliation polling repairs missed or delayed events. The selected Instantly plan must be verified against the PRD's domain ordering, per-candidate personalization, event, and reply-thread requirements.

### HeyReach

LinkedIn campaigns remain manual in HeyReach. Provena exports LinkedIn-only candidates as HeyReach-formatted CSV and polls replies read-only into the unified Triage message model, matching by LinkedIn URL. Sending replies from Provena is optional and remains pending the week-one endpoint and plan spike; the required fallback is copy-and-paste.

Read-only polling cannot guarantee immediate provider-side suppression. The spike must confirm a reliable stop/remove endpoint; without one, V1 requires a documented manual emergency stop in HeyReach in addition to Provena's immediate internal suppression.

### Intake and JD extraction

Granola is a transcript source, not a required API integration in V1: the CPL pastes or uploads its output. Stored transcript lines provide evidence references for extracted Role Brain items.

JD URLs are fetched only by a hardened server-side extraction boundary: allowlisted protocols, redirect and timeout limits, response-size and content-type checks, private/reserved-network blocking, sanitization, and explicit failure states. Provena stores the original URL, extracted text, and provenance; pasted text remains the fallback.

The web-research provider for the one-shot Company Brain is not selected. It sits behind a bounded research adapter and must return source provenance plus the fixed PRD schema.

## Slack client workflow

Slack Bolt for JavaScript is the application framework, but the installation topology is deliberately unresolved. The week-one spike must validate both a Provena-workspace app in Slack Connect channels and an app installed in each client's workspace, especially button, modal, thread-event, token, and onboarding behavior. The schema supports either result with explicit installation, workspace, company, channel, and token mappings.

Candidate cards expose **Approve intro** and **Pass**. Pass opens a modal whose structured or free-text feedback cannot be empty; Approve may carry a note. Bolt verifies Slack signatures, acknowledges promptly, authorizes the actor for the mapped client channel, and sends a typed, idempotent command to the application. PostgreSQL records the Submission decision, state event, Feedback Event, and audit before an outbox event starts follow-up work.

Slack stores only routing and presentation identifiers. Candidate-card thread replies sync into the normalized message history. Duplicate or stale actions cannot overwrite a decision, and Slack content never becomes the canonical pipeline or learning state.

Production transport and Render process shape follow the spike result; HTTPS Events API is preferred where topology permits, while Socket Mode remains suitable for local development.

## Jobs, callbacks, and consistency

Inngest runs durable provider workflows. A transactional outbox publishes only committed changes. An inbox deduplicates external events, idempotency keys make commands and side effects retry-safe, and reconciliation jobs repair missed callbacks or polling windows. Provider IDs and raw payload provenance are retained beside normalized records.

Human-facing pages and application routes require a signed-in, allowlisted Supabase user. Slack interactions, Instantly webhooks, OAuth callbacks, and scheduled provider work are explicit machine-route exceptions: they use provider signatures or scoped credentials, replay protection, rate limits, and no browser session.

## AI boundary

OpenAI produces schema-validated classifications, evidence, ranking explanations, and grounded drafts. Company Brain, role brief, criteria, evidence, prompt/schema, model configuration, output, and human overrides are versioned. Models recommend; humans authorize search expansion, outreach, submission, and approval.

AI profile evaluation writes criterion matches, misses, scores, tiers, and reasons; fixed code owns tier thresholds. Grounded drafts retain their input references. Unsupported Brain fields stay empty rather than being inferred.

## Operations and deferred capabilities

Vercel hosts the web app, Supabase hosts data services, Inngest Cloud runs workflows, and Render hosts long-lived integration processes where required. Logs and traces use Sentry and OpenTelemetry with PII and credential redaction. GitHub Actions runs formatting, lint, type, unit, component, browser, accessibility-regression, provider-contract, and domain-transition checks.

ATS integrations, calendar detection, automated scheduling, native sending infrastructure, LinkedIn campaign management, analytics dashboards, and Recharts are deferred beyond V1. Their future adapters consume the same canonical records and event log rather than changing the V1 data model.

The unresolved V1 decisions are the Slack topology, Crust email-verification and personal-address coverage, optional Clay activation, HeyReach reply-send support, Instantly plan capabilities, and the Company Brain web-research provider. Until their spikes pass, the architecture must not encode provider-specific assumptions outside adapters.

## Official references

- [Next.js App Router](https://nextjs.org/docs/app) and [shadcn/ui documentation](https://ui.shadcn.com/docs)
- [Supabase with Next.js](https://supabase.com/docs/guides/getting-started/quickstarts/nextjs) and [database connections](https://supabase.com/docs/guides/database/connecting-to-postgres)
- [Inngest durable execution](https://www.inngest.com/docs/learn/how-functions-are-executed)
- [OpenAI Responses API](https://developers.openai.com/api/reference/resources/responses)
- [Clay developer platform](https://developers.clay.com/)
- [Slack Bolt for JavaScript](https://docs.slack.dev/tools/bolt-js/) and [Slack Connect](https://docs.slack.dev/apis/slack-connect/)
