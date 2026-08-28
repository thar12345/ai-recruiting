# ADR 0001: Supabase SQL owns database migrations

- **Status:** Accepted
- **Date:** August 27, 2026
- **Decision owners:** Provena engineering
- **Supersedes:** The migration-authority spike in `DATABASE_ARCHITECTURE.md`

## Context

Provena uses Prisma for typed server-side queries, but its database also requires custom schemas, extensions, roles, grants, Row Level Security, Supabase Auth hooks, Storage policies, protected functions, partial indexes, and append-only triggers. Maintaining a Prisma migration history and a Supabase migration history would create competing sources of truth.

## Decision

Ordered SQL files under `supabase/migrations/` are the only DDL history. They are created, replayed, and released with the repository-pinned Supabase CLI.

Prisma is a query client, not a migration engine. `packages/database/prisma/schema.prisma` is a checked-in projection of the migrated `app` schema. CI replays SQL into a clean local Supabase stack, verifies the database contract, checks the Prisma projection for drift, and regenerates the client. The following commands are forbidden against every shared environment:

- `prisma migrate dev`
- `prisma migrate deploy`
- `prisma db push`
- `prisma db pull` unless it targets a disposable local database and writes only to a temporary review file

Dashboard SQL is not a third authority. Emergency production SQL must be converted immediately into a forward migration and reconciled with migration history.

## Consequences

- Supabase-specific security and managed-schema behavior can be tested with the same tool that releases it.
- Every schema change must update SQL, database tests, and the Prisma projection in one pull request.
- Every migration records its physical revision and explicit minimum runtime
  revision atomically with its DDL; additive releases retain the current floor.
- Prisma convenience migration commands are unavailable, but schema ownership is unambiguous.
- Application startup never performs DDL.

## Verification

`pnpm db:reset`, `pnpm db:test`, `pnpm db:drift`, and `pnpm db:generate` must pass from a clean clone. Production uses `supabase db push --db-url "$DIRECT_URL"` from the protected release workflow exactly once.

`pnpm lint:migration-authority` rejects Prisma migration histories and the
bounded set of static Prisma write or introspection commands recognized in
repository execution surfaces. Its sole introspection exception is the reviewed
non-force callsite in `scripts/database/local-prisma-introspection.ts`: drift
verification will consume two independent results from separate private schemas
seeded from the exact checked schema, and no database URL is accepted in command
arguments. The verifier pins the complete reviewed source fingerprint rather
than granting a filename-wide exception.

See [Supabase Implementation](../SUPABASE_IMPLEMENTATION.md).
