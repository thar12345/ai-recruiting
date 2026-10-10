# Runbook: scoped sending health, adoption and calendar

Mixed. Local acceptance steps are local-disposable. Anything with `--environment staging` or the health workflow is hosted: read `guardrails.md` first and stop for approval. Scoped sending is a narrow grant (one campaign, one inbox, named Members, a fixed calendar). It permits no sending until ordinary exact-version review and Resume, and only inside its calendar.

Contents: commands, trigger, preconditions, steps (grant, health, adoption, calendar, day-plan repair), verification, rollback, evidence, drift.

## Commands in the tree

| Purpose                                      | Command                                                                                                                                                     | Environments               |
| -------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------- |
| Approve or revoke a scoped grant             | `pnpm sending:scoped-authority --environment <env> --request-file <file>` (`scripts/operators/scoped-sending-authority.ts`)                                 | local, staging, production |
| Adopt an existing inactive provider campaign | `node --conditions=react-server --import tsx scripts/operators/scoped-sending-adoption.ts --environment <env> --request-file <file>`                        | local, staging             |
| One bounded health read                      | `node --conditions=react-server --import tsx scripts/operators/scoped-sending-health.ts --environment staging --request-file <file>`, or the workflow below | staging only               |
| Temporary calendar amend or restore          | same Node form with `scripts/operators/scoped-sending-calendar.ts`                                                                                          | local only                 |
| Align mailbox identity                       | same Node form with `scripts/operators/sending-mailbox-identity-alignment.ts`                                                                               | local only                 |

All take exactly four arguments: `--environment <env> --request-file <file>`. The request file must be a regular, non-symlink file with mode `0600` (no group or other bits). Size limits: 65,536 bytes for authority and adoption, 16,384 for health. The staging project is pinned in `scripts/operators/scoped-sending-staging-target.ts`; every staging command refuses any other project, region other than `us-east-1`, or an invalid owner URL.

## Trigger

An operator needs to approve or revoke a scoped grant, adopt a provider campaign for scoped acceptance, refresh a connection's health while ordinary provider execution is closed, shorten or restore a local calendar, or repair an unused day plan.

## Preconditions

- Private shell for local runs: owner `DIRECT_URL` and `INSTANTLY_API_KEY` (adoption, health, calendar, alignment) loaded privately. Never put either in arguments, logs or a committed file.
- Request files carry ids, the workspace key, and the credential SHA-256 digest only, never the key. The command refuses a digest that does not match the loaded key.
- Local-only commands refuse any non-local owner URL.
- The `approve` request keys are exactly `operation`, `actorMemberId`, `actorAuthUserId`, `idempotencyKey`, `correlationId` and `scope`. Scope keys: `campaignId`, `sendingInboxId`, `providerConnectionId`, `sourceVersionId`, `providerWorkspaceKey`, `providerCredentialSha256`, `payloadSha256`, `memberIds`, `members`, `days`, `validFrom`, `validUntil`. `revoke` carries `grantId` and `reason`. Parsers reject any extra or missing key.
- Runtime selection (workflows only): `SENDING_AUTHORITY_POLICY` (blank is the general policy; the scoped policy needs an exact protected grant) and `SENDING_SCOPED_GRANT_ID`. Malformed or mixed configuration fails closed (`.env.example`).

## Steps

1. Confirm the recipient cohort and that no staging or production permission is implied by a local request. (approval: none)
2. Approve the scope: write the request file privately, then run `pnpm sending:scoped-authority --environment local --request-file <file>`. Success prints a result line and: "Scope recorded; no sending authority until exact-version client review and Resume, and all runtime gates pass." (approval: none for local, EXPLICIT for staging or production)
3. Adoption of an existing inactive campaign. (approval: none for local, EXPLICIT for staging)
   - First use the ordinary product Pause and require provider confirmation. Save the final copy through the editor.
   - Prepare the request in the existing scoped approval shape with an active Member and Auth pair, three-step day-0, day-1, day-2 copy and a fixed calendar.
   - Run the adoption command. It verifies the real workspace, permits only first-time absent binding, compares the existing campaign to its acknowledged copy and freezes the new copy for Resume. It exhausts empty leads, subsequences and sent or received history inside a short database lease, using the shared history admission and cooldown. Any unknown result, prior sending, stale input or nonempty inventory refuses adoption. Never delete provider records or clear effects to retry.
   - A success returns only grant and campaign ids (`approved` or `replayed`). Select that exact grant in the local workflow configuration and verify runtime readiness. A committed approval is replayable after a lost response.
4. Health (staging, hosted): dispatch `.github/workflows/scoped-sending-health.yml` from `main`. Inputs: `request_json` (the exact nine-key scope: `projectRef`, `campaignId`, `sendingInboxId`, `providerConnectionId`, `providerWorkspaceKey`, `providerCredentialSha256`, `actorMemberId`, `actorAuthUserId`, `correlationId`; no key) and `workers_drained` (true). (approval: EXPLICIT, hosted workflow dispatch)
   `gh workflow run scoped-sending-health.yml --ref main -f request_json='<request-json>' -f workers_drained=true`
   The job first requires successful `CI` and `Database` push runs for the exact SHA, `INNGEST_ENVIRONMENT` equal to `staging`, and the `provena-workflows` Inngest app archived. It then performs exactly one GET to the provider plan-details endpoint (`scopedHealthProbeFetch`: no redirects, no retries) and persists the result. The gates `INSTANTLY_PROVIDER_EXECUTION_ENABLED`, `SND06_INACTIVE_CAMPAIGN_ENABLED` and `TRIAGE_REPLY_SEND_ENABLED` must be blank or `0`. `SENDING_RELEASE_ENABLED` may be `1` (web intent admission only). Output is `recorded` with status; the process exits 1 unless the status is `connected`.
5. Temporary local calendar (only when earlier local delivery is explicitly authorized): request `operation: "amend_calendar"` with `grantId`, the one reviewed time zone fixed in the script, and the credential digest. It needs fresh proof of an inactive, empty provider campaign, preserves the original grant, recipients, copy, generation, ledger and lifetime limit, and adds earlier stop obligations. Record the returned expiry and keep the matching scoped worker running until expiry and cleanup. Restoration is automatic via the stop recovery (`recover-scoped-sending-stops-v1`) and can be requested with `{"operation":"restore_calendar","grantId":"<grant-id>"}`; outcomes `restored`, `replayed`, `not_due`, `conflict`. Inspect both the restoration receipt and provider stop receipts. A `conflict` is investigated, never overwritten. (approval: none, local)
6. Unused oversized day plan: new plans are capped at the approved day ceiling. For a historical, entirely unused oversized plan, the release operator may call `private.repair_unused_scoped_sending_day_plan(grant_id, credential_sha256)` over the privately configured operator connection. Require `repaired`; inspect `unchanged`; `refused` preserves everything. It refuses any existing effect, admission, current-generation control, serialization, enrollment or release activity. Never clear those records to make a repair eligible. (approval: none local, EXPLICIT hosted)

## Verification

Each command printed its one-line JSON result or the fixed success line. Workflows `/api/ready` reports gates as intended. Real delivery, day renewal, reply handling and final shutdown evidence are separate from automated tests. Automated proof: `pnpm test:scripts` for the parsers; `pnpm test:sending-release-authority-concurrency --confirm-disposable-local` for the ledgers.

## Rollback

Revoke a grant with `operation: "revoke"`. Close gates by clearing their variables and releasing. Do not delete provider records.

## Evidence to record

Grant id, campaign id, outcome (`approved`, `replayed`, `recorded`), health status, workflow run id, calendar expiry and restoration outcome. No keys, digests of keys, workspace key, addresses or copy.

## Drift notes

- changed: adoption now accepts `--environment staging` as well as `local`.
- removed: the "scoped staging procedure", "local acceptance status", maintenance and bridge plan documents no longer exist. The maintenance workflows `prepare-staging-maintenance.yml` and `backup-staging-maintenance.yml` remain (`failed-application-release.md`).
- Fixed failure lines: `Scoped sending authority operation failed.`, `Scoped sending adoption failed.`, `Scoped staging health probe failed.`
