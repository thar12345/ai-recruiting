# Runbook: Slack degradation

Hosted. Read `guardrails.md` first. Slack client approval is off unless `SLACK_CLIENT_APPROVAL_ENABLED` is exact `1` on both apps with `SLACK_SIGNING_SECRET` and `SLACK_BOT_TOKEN` (`.env.example`).

## Trigger

Slack cards stop posting, button actions fail, a client channel looks disconnected, or Slack reports an incident.

## Preconditions

- Entry points: web `POST /api/slack/events` and interactions (`apps/web/src/app/api/slack/events/`), which verify the Slack signature and timestamp (`handler.ts`). Workers: `post-submission-card-v1`, `check-slack-channels-v1`, `process-slack-inbox-v1`, `provision-slack-channel-v1`, `invite-slack-channel-member-v1` (`apps/workflows/src/inngest/`).
- Submission states include `pending`, `posting`, `post_failed`, `awaiting_delivery`, `withdrawn` (baseline schema plus `20260923120000_slack_submission_delivery_runtime.sql`).

## Steps

1. Confirm web ingress health, signing failures, Slack status, bot installation and channel membership, and token status. (approval: EXPLICIT, hosted read)
2. Preserve accepted actions in the inbox. Check existing decision state before asking a client to click again. (approval: none)
3. If card posting fails, keep the Submission in `post_failed` with its pending operator task. Do not mark it submitted or start any pending-age timer until a post succeeds. Retry and withdraw are the Triage product controls (`apps/web/src/features/triage/submission-delivery-actions.ts`), not table edits. (approval: EXPLICIT)
4. If thread sync lags, reconcile recent mapped threads. Do not infer pipeline state from Slack text. (approval: EXPLICIT)
5. If the app was removed or the channel disconnected, mark the connection and channel degraded and block publishing with a clear CPL fix action. `check-slack-channels-v1` records channel health. (approval: EXPLICIT)
6. After recovery, replay idempotently and verify card, action and thread behavior with a synthetic submission. (approval: EXPLICIT)
7. To stop Slack-driven work entirely, clear `SLACK_CLIENT_APPROVAL_ENABLED` on both apps and release. Authenticated actions then report not enabled. (approval: EXPLICIT, gate change)

## Verification

A synthetic submission posts a card, a button action records exactly one decision, the thread maps to its record, and no `post_failed` submission lacks an open task.

## Rollback

Re-enable the gate on both apps together, then release. Never leave one app on and the other off.

## Evidence to record

Slack status reference, failing stage (signature, post, sync, channel), counts of affected submissions, task ids resolved, synthetic submission id and outcome. No channel ids, message text or tokens.

## Drift notes

- changed: Submit from Triage now leads to Slack delivery (card post, withdraw, retry). The old "nothing is posted" statement no longer holds. See `triage-enablement.md`.
