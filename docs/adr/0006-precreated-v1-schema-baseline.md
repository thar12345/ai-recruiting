# ADR 0006: Precreate the dormant V1 relational schema baseline

- **Status:** Accepted
- **Date:** August 29, 2026
- **Decision owners:** Provena engineering
- **Supersedes:** Feature-owned timing for creation of the V1 product tables in
  `DATABASE_ARCHITECTURE.md` and `SUPABASE_IMPLEMENTATION.md`

## Context

The accepted database architecture defines one normalized V1 relational model
across intake, sourcing, review, outreach, messaging, integrations, and reliable
background work. It originally deferred each table family to the full-stack
feature that would first use it. That timing kept infrastructure narrow, but it
also required feature teams to translate pieces of one interdependent catalog
while implementing behavior, increasing the chance of incompatible names,
relationships, and migration assumptions.

Table creation and feature activation are separate decisions. An empty relation
with default-deny privileges does not provide authentication, persistence to the
fixture-backed UI, a valid business command, provider execution, or a workflow.

## Decision

Create the accepted V1 table and PostgreSQL-enum catalog together as one
additive, dormant baseline in the ordered Supabase SQL migration history. Mirror
its queryable `app` relations in the checked Prisma projection and classify every
table for backup. Local development and CI replay that same checked history.

The baseline owns physical structure: columns, keys, relationships, stable
controlled values, local checks, indexes, ownership, RLS enablement, immutable
row protection where the contract is already settled, and default-deny
privileges. It contains no client or candidate seed data and grants no broad web,
worker, Supabase API, or browser access to product tables.

Narrow copied scope/provenance columns are part of that physical contract where
composite FKs must prevent cross-Company, Role, Person, Strategy, Campaign
version, provider, or channel attachment. Lifecycle-safe guards permit JD fetch
results and prompt activation/retirement to advance only in their valid one-way
phases. Outbox dispatch fields may advance, but its durable intent and original
`first_eligible_at` age anchor never change.

Feature slices still own all behavioral activation, including:

- authentication and Company/Role authorization;
- application commands, repositories, protected SQL functions, and transaction
  boundaries;
- narrowly reviewed runtime grants and policies;
- provider adapters, AI execution, Inngest functions, and external side effects;
- UI persistence, mutations, synthetic fixtures, and behavior/failure-path tests;
- forward migrations for any baseline evolution required by implemented behavior.

Supabase SQL remains the sole DDL authority under ADR 0001. A checked baseline is
not evidence that hosted staging has received it; staging changes only through
the protected release workflow after local validation and an explicitly
authorized committed release.

## Consequences

- Feature developers start from one shared relational vocabulary and normally
  need only small forward migrations when implemented behavior refines it.
- The complete empty catalog is present locally even while most tables have no
  authorized writer or application repository.
- Schema presence must never be reported as live product behavior. The web UI
  remains fixture-backed until feature slices replace those fixtures.
- Precreated tables increase the review surface and can preserve an imperfect
  assumption longer. Every later correction therefore remains an explicit,
  tested, forward migration rather than a permanent Dashboard edit.
- Runtime access stays fail-closed. A feature cannot rely on table existence as a
  substitute for authorization, suppression, approval, idempotency, or a valid
  state transition.

## Verification

Clean local replay must prove the exact catalog, ownership, RLS, default-deny
runtime access, immutable-row protections, Prisma projection, backup
classification, and schema revision. The applicable gates are `pnpm db:reset`,
`pnpm db:test`, `pnpm db:drift`, `pnpm db:generate:check`,
`pnpm backup:recovery:smoke`, and `pnpm check:foundation`.

Any staging application is a separate protected release with target-identity,
dry-run, compatibility-window, hosted database, and application-readiness
evidence.

See [Database Architecture](../DATABASE_ARCHITECTURE.md) and
[Supabase Implementation](../SUPABASE_IMPLEMENTATION.md).
