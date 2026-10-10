# Runbook: webhook signature failures, and authorizing an Instantly webhook resume

Hosted. Read `guardrails.md` first. Never disable signature, bearer or replay verification to get traffic through.

Contents: trigger, how each intake authenticates, steps, resume authorization, verification, rollback, evidence, drift.

## Trigger

- Valid provider traffic is rejected after a secret, URL or configuration change (401 or 503 spikes at an intake route).
- Isolated invalid traffic (probing, replays). That is expected rejection, not an incident, unless volume threatens availability.
- A task `sending_webhook:resume_required:<provider-connection-id>` is open.

## Preconditions: how each intake authenticates

| Intake                  | Route                                                                           | Check                                                                                                                            |
| ----------------------- | ------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| Instantly events        | `apps/workflows/src/app/api/webhooks/instantly/[connectionPublicId]/handler.ts` | `Authorization: Bearer` equals `INSTANTLY_WEBHOOK_SECRET` (constant time), the URL id is a valid UUID, and the connection exists |
| Slack events and clicks | `apps/web/src/app/api/slack/events/handler.ts`                                  | Slack signature over the raw body with `SLACK_SIGNING_SECRET`, plus `x-slack-request-timestamp` window                           |

Instantly responses are content-free: `202` accepted, `400` bad body, `401` bad bearer, bad id or unknown connection, `413` too large, `503` secret absent or store failure. Instantly uses a bearer token, not a body signature, so raw-body and timestamp checks apply to Slack only.

## Steps

1. Separate isolated invalid traffic from valid provider traffic that fails after a change. Count by status code from sanitized logs (`@provena/observability`); never log or record bodies or headers. (approval: EXPLICIT, hosted log read)
2. Instantly: confirm the provider webhook sends the bearer value that equals the installed `INSTANTLY_WEBHOOK_SECRET`, the callback URL carries the exact connection public id, and the workflows app has the secret (`GET /api/ready` does not show it; a `503` does). Do not use the connection's internal id in place of the public route id. (approval: EXPLICIT, provider console read)
3. Slack: confirm server clock, that the body is read raw, content type unchanged, the request timestamp is within the allowed window, the endpoint URL is right, and the current signing secret is installed on web. (approval: EXPLICIT)
4. Do not disable verification. If the provider cannot deliver, use reconciliation polling (`reconcile-sending-v1`, every five minutes) while ingress is fixed. (approval: none, prohibition)
5. Rotation. For a provider with a reviewed versioned-secret update command, rotate with overlap and verify with a signed sandbox fixture. Instantly webhook secret rotation has no such command in the tree: disable the affected subscription, contain sending, rely on bounded polling, and escalate instead of replacing the secret out of band (`leaked-credential.md`). (approval: EXPLICIT)

## Authorize an Instantly webhook resume

Provider observation may open `sending_webhook:resume_required:<provider-connection-id>` but never resumes on its own. Do this only after a human has verified, in Instantly, the exact disabled subscription and callback URL.

1. Record the provider connection UUID and the exact open operator-task UUID from the incident evidence. (approval: none)
2. From the repository-managed operator shell using the worker database login, run only the narrow security-definer command. Never update `app.operator_tasks` directly. (approval: EXPLICIT, hosted SQL write)

   ```sql
   select * from private.authorize_sending_webhook_resume(
     '<provider-connection-uuid>'::uuid,
     '<operator-task-uuid>'::uuid,
     pg_catalog.transaction_timestamp());
   ```

   The function is worker-only (`supabase/migrations/20260908071000_sending_webhook_recovery.sql`).

3. Require outcome `completed`. `conflict` means the task, connection, scope, lifecycle or prior transition no longer matches. Stop and re-inspect; do not substitute another identifier.
4. Let the normal reconciliation workflow run. It uses the completed task as the immutable resume-effect subject, verifies provider readback and consumes that exact transition. Confirm the task is no longer offered and webhook lifecycle is active before lifting containment.

## Verification

Valid synthetic deliveries return `202` and appear in the inbox; the inbox processor drains; no verification was relaxed; for resume, the task is completed and lifecycle reads active.

## Rollback

Restore the previous secret only if the new one is the cause and the old one was not leaked. A resume that should not have happened is stopped by disabling the provider subscription and containing sending (`suppression-or-unintended-send.md`).

## Evidence to record

Status-code counts and window, which intake, connection UUID and task UUID (identifiers only), the `completed` outcome, reconciliation run id. No bearer values, signatures, bodies or URLs with ids.

## Drift notes

- changed: the old doc spoke of one signature-and-timestamp scheme for every provider. Instantly now uses a bearer token plus the connection public id.
