# ADR 0003: Supabase Vault stores dynamic provider credentials

- **Status:** Accepted
- **Date:** August 27, 2026
- **Decision owners:** Provena engineering and security

## Context

Provena needs two kinds of secrets: static deployment configuration and credentials created or rotated while the product is running. Per-Company OAuth tokens cannot be managed as Vercel environment variables, while putting every secret in PostgreSQL plaintext would expose them to ordinary queries and backups.

## Decision

- Vercel, GitHub Actions, Inngest, Supabase, Sentry, and optional Railway secret stores hold static, environment-scoped credentials required to boot a deployable.
- Supabase Vault holds dynamic provider credentials, including provider OAuth access/refresh tokens and the V1 Slack installation bot token.
- `app.provider_connections.credential_secret_ref` stores only the Vault secret UUID.
- Only narrowly scoped `private` `SECURITY DEFINER` functions may create, replace, read, or revoke a provider secret. Ordinary Prisma models do not expose `vault` schemas or decrypted values.
- Secret reads require provider/connection purpose, write a redacted Audit Event, and are granted only to the runtime role that executes that provider operation. Secret values never enter logs, traces, Inngest events, step results, error messages, or database JSON payloads.

Static secrets are never copied into Vault merely to centralize them. Dynamic secrets are never copied into Vercel merely to simplify a handler.

Vault is currently a Supabase Public Alpha capability. Production use is conditional on a staging restore/root-key recovery exercise and acceptable Supabase support. If that gate fails, engineering must supersede this ADR and use AWS Secrets Manager behind the same opaque credential reference/port before live tokens are stored; plaintext PostgreSQL is not a fallback.

## Consequences

- Runtime credential rotation does not require an application deployment.
- Database restore procedures must verify Vault/root-key recovery and rotate provider credentials if recovery cannot be proven.
- The web role receives only the narrow Slack modal token accessor needed for a verified interaction; it cannot enumerate or retrieve other provider credentials.
- Local development uses fake credentials and adapter fixtures by default.

## Verification

Database tests prove that runtime roles cannot query Vault directly, the wrong provider/connection cannot retrieve a secret, revocation is immediate, and Audit Events contain no secret material.

See [Supabase Implementation](../SUPABASE_IMPLEMENTATION.md) and [Operations Runbooks](../OPERATIONS_RUNBOOKS.md).
