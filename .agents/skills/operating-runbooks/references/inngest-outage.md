# Runbook: Inngest outage

Hosted. Read `guardrails.md` first. For registry or function changes use `adding-an-inngest-function`.

## Trigger

- Inngest status page shows an incident, or event delivery and function runs stop.
- Dispatcher runs log `inngest_unavailable`.
- A release fails at the cloud registry sync or canary step.

## Preconditions

- PostgreSQL holds all durable intent. Nothing in the web app calls providers as a workaround.
- Environment secrets involved: `INNGEST_EVENT_KEY`, `INNGEST_SIGNING_KEY`, optional `INNGEST_SIGNING_KEY_FALLBACK` (only during rotation), `INNGEST_API_KEY` (`infrastructure/vercel/README.md`, Installed protected values and rotation).

## Steps

1. Confirm Inngest status, the workflows endpoint (`/api/health`, then `/api/ready`) and signing-key validity. (approval: EXPLICIT, hosted read)
2. Leave outbox rows unpublished or leased only until expiry. Each lane dispatcher classifies an unreachable Inngest as `inngest_unavailable` and schedules a retry rather than dead-lettering, so the backlog survives the outage. (approval: none)
3. If immediate wake attempts amplify errors, disable only those. Keep each dispatcher's one-minute cron ready, or pause only the affected dispatcher in the dashboard if partial availability makes its runs fail noisily (`outbox-inbox-backlog.md`). (approval: EXPLICIT)
4. Do not call providers directly from web. (approval: none, prohibition)
5. When service returns, sync the exact current registry and trigger counts. The maintained manifest is `scripts/local/verify-workflow-runtime.ts`; it includes `recover-scoped-sending-stops-v1`, whose five-minute sweep stays registered when scoped authority is inactive and then does no work. Sync through the protected release path or the dashboard for the environment. (approval: EXPLICIT)
6. Unpause and invoke each affected dispatcher once. Bound concurrency to prevent a provider burst. Watch oldest outbox age and dead letters. (approval: EXPLICIT)
7. Reproduce the registry and provider-free workflow paths locally with injected fakes. (approval: none, local disposable)
   `pnpm test:integration` (run `pnpm local:setup` first).

## Verification

Registry lists the expected functions and trigger counts. The triggerless `infrastructure-canary` completes with its exact expected output (`apps/workflows/src/inngest/infrastructure-canary.ts`). Oldest outbox age falls and dead letters do not grow.

## Rollback

Re-pause any dispatcher you resumed if a burst appears. If a registry sync was wrong, resync the previous deployment's `/api/inngest` URL (`failed-application-release.md`).

## Evidence to record

Status incident reference, outage window, which functions were paused and resumed, registry function and trigger counts, canary outcome, outbox age before and after. No keys.

## Drift notes

- changed: the old doc linked a "maintained registry manifest". It is `scripts/local/verify-workflow-runtime.ts`.
