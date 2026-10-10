# Secret classes

Names only. Never write a value, a project reference, an account identifier or a hosted URL into code, comments, tests or this skill. Sources: `packages/config/src/internal/runtime-env.ts`, `environment-boundary.ts`, `.github/workflows/deploy-staging.yml`, `deploy-production.yml`, `infrastructure/vercel/README.md`.

Contents: [Classes](#classes), [Runtime names by class](#runtime-names-by-class), [Never in a runtime](#never-in-a-runtime), [Where hosted values live](#where-hosted-values-live), [What a code task may do](#what-a-code-task-may-do).

## Classes

| Class                  | Rule                                                                                                                         | In the deploy workflows                        |
| ---------------------- | ---------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------- |
| Public build value     | Prefixed `NEXT_PUBLIC_`, browser-visible, never grants access. Only the names in `WEB_PUBLIC_ENVIRONMENT_NAMES` are allowed. | `vars.` (the Sentry DSN is read from a secret) |
| Gate                   | Non-secret exact-`1` switch ending `_ENABLED`.                                                                               | `vars.`                                        |
| Non-secret value       | Origins, policy selectors, identifiers, telemetry endpoints.                                                                 | `vars.`                                        |
| Runtime secret         | Needed to boot or to call a provider. Forwarded to one deployment only.                                                      | `secrets.`                                     |
| Release-only secret    | Control-plane access. Never enters a Vercel runtime or a browser bundle.                                                     | `secrets.` or `vars.`                          |
| Backup-only credential | Backup and recovery access. Never enters a runtime.                                                                          | protected backup jobs                          |
| Local-only value       | `INNGEST_DEV`, `INNGEST_BASE_URL`. Hosted config rejects them as "is local-only".                                            | not deployed                                   |

## Runtime names by class

Shared by both apps:

- Secrets: `INNGEST_EVENT_KEY`, `HEALTHCHECK_TOKEN`, `INTERNAL_SERVICE_TOKEN`, `SLACK_SIGNING_SECRET`, `SLACK_BOT_TOKEN`. The two Slack secrets are forwarded only when `SLACK_CLIENT_APPROVAL_ENABLED` is exact `1`.
- Gates: `SENDING_RELEASE_ENABLED`, `TRIAGE_CLASSIFIER_ENABLED`, `TRIAGE_REPLY_SEND_ENABLED`, `SLACK_CLIENT_APPROVAL_ENABLED`.
- Values: `APP_ENV`, `APP_VERSION`, `APP_ORIGIN`, `WORKFLOWS_ORIGIN`, `LOG_LEVEL`, `OTEL_SERVICE_NAME`.

Web only:

- Secret: `DATABASE_URL` (sourced from the web database URL secret).
- Gate: `TRIAGE_INBOX_ENABLED`.
- Values: `WORKFLOWS_INTERNAL_BASE_URL`; public `NEXT_PUBLIC_APP_ENV`, `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, `NEXT_PUBLIC_SENTRY_DSN`.

Workflows only:

- Secrets: `WORKER_DATABASE_URL`, `INNGEST_SIGNING_KEY`, `INNGEST_SIGNING_KEY_FALLBACK`, `OPENAI_API_KEY`, `CRUSTDATA_API_KEY`, `INSTANTLY_API_KEY`, `INSTANTLY_WEBHOOK_SECRET`. The two Instantly secrets are forwarded only when `INSTANTLY_PROVIDER_EXECUTION_ENABLED` is exact `1`.
- Gates: `INSTANTLY_PROVIDER_EXECUTION_ENABLED`, `CONTACT_ENRICHMENT_ENABLED`, `SND06_INACTIVE_CAMPAIGN_ENABLED`.
- Values: `SENDING_AUTHORITY_POLICY`, `SENDING_SCOPED_GRANT_ID`, `TRIAGE_REPLY_DRILL_SEND_ID`, `TRIAGE_REPLY_DRILL_EXPIRES_AT`, `SLACK_CORE_MEMBER_USER_IDS` (forwarded only with the Slack gate).

Telemetry, per deployable: `SENTRY_DSN` and `OTEL_EXPORTER_OTLP_HEADERS` are secrets; `OTEL_EXPORTER_OTLP_TRACES_ENDPOINT` is a variable. The deploy workflows map each app's own source names (`SENTRY_WEB_*`, `SENTRY_WORKFLOWS_*`) onto these runtime names.

A single-app name is rejected from the other app when hosted, because the boundary is computed from the two name lists. Local and test environments skip that rule. Release-only and backup-only names are rejected in every environment.

## Never in a runtime

Two lists in `packages/config/src/internal/environment-boundary.ts` hold names that both runtimes reject at load time:

- `RELEASE_ONLY_NAMES`: control-plane access for Inngest, Sentry, Supabase and Vercel, plus the web and workflows Sentry source names.
- `BACKUP_ONLY_NAMES`: backup database, storage S3 and AWS role, bucket and key names.

`NEXT_PUBLIC_*` names outside the public allowlist are rejected too. Never add a secret under that prefix.

## Where hosted values live

- GitHub environments `staging` and `production` (`environment:` in the two deploy workflows). Secrets are encrypted environment secrets. Gates and non-secret values are environment variables.
- The Vercel projects store no persistent custom runtime values. The release passes deployment-scoped `--env` values on `vercel deploy` (`infrastructure/vercel/README.md`, and the deploy steps in both workflows). Do not describe a gate as "set in the Vercel project".
- Local values live in ignored `.env.local` files at the root, `apps/web` and `apps/workflows`, written by `pnpm local:setup` only when absent. Provider values there stay blank unless a developer chooses otherwise. Do not read or print those files.
- `.env.example` is the reference list. It holds placeholders, never real values, and is never copied.
- Staging and production hold separate values. Production steps follow `infrastructure/vercel/PRODUCTION_RELEASE.md`.

## What a code task may do

- Add and rename variables in code, tests, `.env.example`, scripts and workflow files, using names only.
- Not set, rotate, read or print a hosted credential, change a provider account, deploy, dispatch a release or backup workflow, or touch production data (`AGENTS.md` "Security and authority"). If the task needs a hosted value, say which name the operator must set and stop.
- Not put a real or realistic secret in a fixture. Use obvious synthetic strings such as the `test-only-...` values in `packages/config/test/fixtures.ts`.
- Keep every provider path off without its key (`README.md`). Never weaken a placeholder rule (`rejectPlaceholder` rejects `fake-local-only` when hosted) to make a test pass.
- Hosted rollout, rotation and the operator steps belong to `operating-runbooks`; release gating belongs to `preflighting-a-release`.
