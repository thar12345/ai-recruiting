# Provena OS Technology Stack

**Status:** Accepted architecture, implementation in progress<br>
**Last updated:** August 25, 2026

Provena OS is an internal recruiting operations product with Slack as its client surface. It begins as a TypeScript modular monolith with adapters for external systems.

This is the accepted target architecture; packages and hosted services are added as implementation reaches them.

## Core principle

**Supabase PostgreSQL is the source of truth.** Slack is a client interaction surface, Clay is an automation and enrichment layer, and other providers execute external work. They never own canonical candidates, pipeline state, decisions, suppression rules, or audit history.

Human approval gates search expansion, outreach, submission, and approval. External side effects run asynchronously and idempotently after state is committed.

```mermaid
flowchart LR
    WEB[Next.js internal OS] --> APP[Application and domain layer]
    SLACK[Slack Bolt app] --> APP
    APP --> DB[(Supabase PostgreSQL)]
    APP --> FILES[Supabase Storage]
    DB --> JOBS[Inngest]
    JOBS --> CLAY[Clay]
    JOBS --> AI[OpenAI]
    JOBS --> SLACK
    JOBS --> EXT[Outreach, ATS, calendar]
```

## Selected stack

| Area                   | Technology                                            | Role                                                                        |
| ---------------------- | ----------------------------------------------------- | --------------------------------------------------------------------------- |
| Language and workspace | TypeScript, pnpm workspaces                           | Strict, shared types across web, jobs, and integrations                     |
| Internal web app       | Next.js App Router, React                             | Operator UI, authenticated mutations, OAuth callbacks, and webhooks         |
| UI                     | Tailwind CSS, shadcn/ui                               | Provena-owned accessible component system                                   |
| Product UI utilities   | TanStack Table, React Hook Form, Zod, Recharts        | Dense tables, forms, validation, and funnel/health charts                   |
| Database               | Supabase PostgreSQL                                   | Canonical transactional and reporting store                                 |
| Data access            | Prisma                                                | Typed server-side queries and checked-in migrations                         |
| Authentication         | Supabase Auth with Google OAuth                       | Internal access restricted to approved Provena Google Workspace users       |
| Files                  | Private Supabase Storage buckets                      | Resumes, intake material, and generated artifacts                           |
| Background jobs        | Inngest                                               | Durable steps, retries, schedules, concurrency, and event waits             |
| Automation             | Clay                                                  | Sourcing, enrichment, verification, research, and optional early sequencing |
| AI                     | OpenAI Responses API with Structured Outputs          | Classification, evidence extraction, ranking support, and grounded drafts   |
| Client surface         | Slack Bolt for JavaScript and Slack Connect           | Candidate review, feedback, messaging approval, and notifications           |
| Operations             | Vercel, Render, Sentry, OpenTelemetry, GitHub Actions | Hosting, observability, and CI/CD                                           |
| Testing                | Vitest, Testing Library, Playwright                   | Domain, component, integration, and critical workflow coverage              |

Next.js handles the internal UI, short mutations, OAuth, and webhooks. Inngest handles long-running sourcing, AI, outreach, synchronization, and follow-ups. shadcn/ui is the canonical design system; product components are composed from its primitives.

## Supabase boundary

Supabase combines three responsibilities:

- **PostgreSQL** stores canonical recruiting state, versioned role intelligence, messages, decisions, provider mappings, suppression state, and audits.
- **Auth** signs in approved internal staff through Google. Application services enforce authorization; Row Level Security adds defense in depth.
- **Storage** uses private buckets and short-lived signed URLs. Resumes and internal notes are not copied into Slack.

A candidate is a person; a candidacy is that person's role-specific workflow. They remain separate so one person can be considered for multiple roles.

Prisma is server-only. Runtime traffic uses a pooled connection and migrations use a direct connection. Service-role keys and encrypted provider tokens never reach browsers or Clay tables.

## Clay boundary and flow

Clay handles search, enrichment, verification, research, evidence extraction, signals, and draft personalization. MVP sequencing may sit behind a provider-neutral interface.

Provena owns identities, pipeline state, versioned search/role data, decisions, replies, approved messaging, suppression, permissions, retries, and analytics.

The standard Clay flow is:

1. Provena persists a role/search version and starts an Inngest job.
2. The job sends stable IDs and an idempotency key to Clay.
3. Clay performs its work; a callback or reconciliation poll retrieves the result.
4. Provena validates it with Zod and stores normalized data plus raw provenance.

Polling backs up callbacks so a missed event cannot strand a run. Provena retains the Clay recipe/version and external IDs. Another outreach provider can later replace Clay sequencing without changing the domain.

## Slack client workflow

One Provena-owned Bolt app is installed in Provena's workspace and invited into a private Slack Connect channel per client role.

Candidate cards expose **Approve**, **Pass**, and **Request more information**. Bolt verifies the signature, acknowledges within three seconds, authorizes the user, and sends a typed command to the application. PostgreSQL records the transition and audit; an outbox event starts follow-up work; Slack rerenders from the new state.

Slack stores only routing and presentation identifiers. Duplicate or stale actions cannot overwrite a decision. Canvases may be snapshots, but approved messaging and decisions remain in PostgreSQL.

Production uses the HTTPS Events API; Socket Mode is for local development. The schema supports multiple future installations.

## Background jobs and AI

Inngest runs durable provider workflows. A transactional outbox emits committed changes, idempotency keys make retries safe, and event waits cover approvals, replies, and bookings without holding a server open.

OpenAI produces schema-validated classifications, evidence, ranking explanations, and grounded drafts. Company Brain, role brief, criteria, evidence, prompt/schema, model configuration, output, and human overrides are versioned. Models recommend; humans authorize search expansion, outreach, submission, and approval.

Vercel hosts the web app, Supabase hosts data services, Inngest Cloud runs workflows, and an always-on Render service runs Bolt. Logs redact PII and credentials. Tests focus on domain transitions, provider contracts, persistence, and the review-to-Slack-decision workflow.

## Official references

- [Next.js App Router](https://nextjs.org/docs/app) and [shadcn/ui documentation](https://ui.shadcn.com/docs)
- [Supabase with Next.js](https://supabase.com/docs/guides/getting-started/quickstarts/nextjs) and [database connections](https://supabase.com/docs/guides/database/connecting-to-postgres)
- [Inngest durable execution](https://www.inngest.com/docs/learn/how-functions-are-executed)
- [OpenAI Responses API](https://developers.openai.com/api/reference/resources/responses)
- [Clay developer platform](https://developers.clay.com/)
- [Slack Bolt for JavaScript](https://docs.slack.dev/tools/bolt-js/) and [Slack Connect](https://docs.slack.dev/apis/slack-connect/)
