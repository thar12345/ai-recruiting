# Runbook: leaked or suspected credential

Hosted. Read `guardrails.md` first. Rotate immediately, without waiting for proof of use. Never print or paste the secret, even to confirm a rotation.

## Trigger

A secret appeared in a log, commit, issue, build artifact, chat, screenshot or third-party system, or a provider or scanner reports exposure.

## Preconditions

- Classify the credential: static platform token, runtime database login, Inngest key, Slack token or signing secret, provider key, or an internal token.
- Inventory of protected names: `infrastructure/vercel/README.md` (Installed protected values and rotation) for `staging`, and `infrastructure/vercel/PRODUCTION_RELEASE.md` (Protected environment values) for `production`.
- Values go in through interactive prompts so they do not enter shell history: `gh secret set <NAME> --env <staging|production> --repo <owner/repo>`.

## Steps

1. Revoke or rotate at the source. Identify the class (above). (approval: EXPLICIT, credential rotation)
2. Pause the affected integration or deployable. Preserve evidence from audit and platform logs without copying the secret. For a sending credential, clear `INSTANTLY_PROVIDER_EXECUTION_ENABLED` and release workflows (`provider-outage-or-revoked-credential.md`, step 1). (approval: EXPLICIT)
3. Update the source secret store, redeploy or reprovision consumers, validate the replacement, then invalidate the overlap or fallback value. (approval: EXPLICIT)
4. Apply the class-specific procedure. (approval: EXPLICIT each)
   - Database login: `pnpm db:hosted:provision -- <staging|production>` provisions the inactive blue/green login slot (`scripts/database/provision-hosted-database.ts`). Update `WEB_DATABASE_URL` and `WORKER_DATABASE_URL`, deploy and verify consumers on the new slot, then disable or terminate the compromised slot. `DIRECT_URL` is the owner connection; rotate it at Supabase and replace the secret.
   - Inngest signing key: add `INNGEST_SIGNING_KEY_FALLBACK` only during rotation, release, then promote and remove the fallback.
   - `INTERNAL_SERVICE_TOKEN`: generate a new 32-byte value (`openssl rand -hex 32 | gh secret set INTERNAL_SERVICE_TOKEN --env <env> --repo <owner/repo>`) and release both deployables from that one run so web and workflows never hold different tokens.
   - `HEALTHCHECK_TOKEN`: generate at least 64 characters the same way and release both apps.
   - `INSTANTLY_API_KEY`: issue a new key in the Instantly workspace, replace the environment secret, release workflows, then delete the old key.
   - `INSTANTLY_WEBHOOK_SECRET` is an exception. No versioned-secret update command exists in the tree, so do not silently replace it and claim rotation. Disable the affected provider webhook, contain sending, keep bounded history polling active, and escalate until a reviewed rotation exists (`webhook-signature-failures.md`).
   - Slack: rotate `SLACK_BOT_TOKEN` and `SLACK_SIGNING_SECRET` in the Slack app and both apps (`slack-degradation.md`).
   - Other provider keys (`OPENAI_API_KEY`, `CRUSTDATA_API_KEY`): rotate at the provider and replace the workflows secret.
5. Search Git history, build artifacts, logs and issues for exposure. If committed, treat history as permanently compromised even after removal; the rotation is the fix. (approval: none, read-only, `gh` and `git log -S` on a pattern, never the secret itself)
6. Review access, audit and provider actions during the exposure window. Follow the security notification policy owned by product and security. (approval: EXPLICIT for hosted reads)

## Verification

The old value is rejected by its provider. Both apps return `200` from `/api/ready` on the new value. A no-side-effect probe passes (`reconcile-provider-v1` once for provider keys). Inngest syncs on the new key. No consumer still uses the overlap value.

## Rollback

Do not restore a leaked value. If the new value breaks a consumer, fix the consumer or issue another new value. Re-enable the gate only after the probe passes.

## Evidence to record

Credential class and secret name (not value), exposure source and time window, rotation times, who approved, consumers redeployed, probe result, history-search outcome. No value, hash prefix or partial value.

## Drift notes

- changed: the old doc described Vault provider credentials as a rotation class. In the tree, provider keys are workflows-only GitHub environment secrets (`.env.example`), and Vault appears only in a provisioning flag and a staging snapshot guard (`scripts/database/provision-hosted-database.ts`, `scripts/backup/staging-maintenance-snapshot.ts`). Confirm before assuming any Vault credential path.
