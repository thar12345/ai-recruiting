# ADR 0002: Separate Vercel web and workflow projects

- **Status:** Accepted
- **Date:** August 27, 2026
- **Decision owners:** Provena engineering

## Context

The operator application needs browser-facing Auth configuration and inbound verification secrets. Background workflows need powerful provider credentials and a broader worker database role. Combining them in one deployment would make every web function capable of reading workflow secrets and would couple interactive releases to bulk-processing configuration.

## Decision

Use two Next.js deployables from the monorepo:

- `apps/web` -> the `provena-web` Vercel project: operator UI, `/auth/callback`, `/api/slack/events`, health, readiness, and best-effort outbox wake.
- `apps/workflows` -> the `provena-workflows` Vercel project: `/api/inngest`, `/api/webhooks/instantly/[connectionPublicId]`, Inngest functions, provider adapters, polling, reconciliation, and outbox dispatch.

The owner-approved Sending revision 4.1 places the Instantly webhook route in
`apps/workflows`, where the narrowly granted accept command and worker database
role already live. The static webhook bearer remains isolated from the operator
web deployment, and the route exposes no provider execution capability.

Both use the Node.js runtime in `iad1`. They may import source-export shared packages compiled through Next.js `transpilePackages`, but have separate environment-variable sets and database logins. The web exception is narrowly bounded: it receives `INNGEST_EVENT_KEY` for `after()` wake events and may import only `@provena/integrations/<provider>/ingress` subpaths plus the protected Slack-modal credential accessor; it cannot import execution adapters. Create separate staging and production Vercel projects for each deployable. Vercel Git production deployment is disabled; GitHub Actions owns staging and production migration/deployment order. V1 pull requests run CI without live provider side effects and have no hosted preview.

Railway is not provisioned in V1. It remains an extension boundary only for a future measured persistent-connection requirement.

## Consequences

- Bulk and outbound provider credentials do not enter the web project. The only dynamic-token exception is the transient, audited Slack-modal accessor described above.
- The workflow service is independently deployable and observable.
- Releases operate four hosted Vercel projects: web/workflows in staging and production.
- Shared package changes can deploy both projects; path filters may skip genuinely unaffected builds.

## Verification

Each deployment exposes liveness and authenticated readiness. The release
workflow migrates first, verifies and cuts over workflows, syncs Inngest and
runs the neutral infrastructure canary, then verifies and cuts over web.
Feature releases add their own product smoke paths.

See [Environments, Secrets, and Deployment](../ENVIRONMENTS_SECRETS_AND_DEPLOYMENT.md).
