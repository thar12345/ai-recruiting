# Runbook: sending release authority

Hosted for `staging` and `production`. Read `guardrails.md` first. Entry point: `scripts/operators/sending-release-authority.ts`, run as `pnpm sending-release:authority`.

Contents: what it records, trigger, preconditions, every flag, steps, verification, rollback, evidence, drift.

## What it is

Three append-only, default-empty ledgers hold provider capability evidence, release authorizations and revocations. Applying the migration or merging code creates no evidence or authorization, opens no gate, makes no paid request and sends no email. The worker reads the ledgers content-free and derives the provider credential digest itself, so a raw credential never travels through an event, job input, database command or this procedure. Provider-mutating effects (campaign activation, leads add, lead Resume) are admitted only against the exact current authority and evidence (`provider-outage-or-revoked-credential.md`, sending release authority sub-procedure).

## Trigger

A reviewed release needs capability evidence recorded, a release authorized, or an authorization revoked (including as an emergency stop, `suppression-or-unintended-send.md`).

## Preconditions

- Run with the reviewed environment's owner `DIRECT_URL`. The transaction assumes `provena_release_operator`, a non-login, non-inheriting role whose only member is `postgres` with `SET` permitted. Never create, store or distribute a login for it.
- Environment variables checked: `DIRECT_URL`; for hosted also `SUPABASE_PROJECT_REF`, `STAGING_SUPABASE_PROJECT_REF`, `PRODUCTION_SUPABASE_PROJECT_REF`, `SUPABASE_REGION=us-east-1`. Production additionally requires GitHub Actions `workflow_dispatch` on `release-candidate/<full-source-sha>` in repository `provena-eng/provena-os` with `PROVENA_GITHUB_ENVIRONMENT=production`. Use the reviewed `.github/workflows/production-sending-authority.yml` workflow; a local production shell fails closed. A source preflight without production access requires the branch name and checkout to match that exact commit and verifies it is merged into main. Positive operations require successful main-push CI and Database runs for that exact commit and the release-lane guard. Revocation uses a separate concurrency group and does not wait for those checks.
- Inputs contain no provider credential, raw candidate data or recipient PII. The credential and evidence values are SHA-256 digests.
- Local rehearsal is allowed unprompted: `--environment local` accepts only `127.0.0.1:54322`. The proof of the ledgers is `pnpm test:sending-release-authority-concurrency --confirm-disposable-local` and `pnpm test:sending-release-effect-admission-concurrency --confirm-disposable-local`.

## Flags (every flag is required; repeats, unknown flags and odd argument counts are rejected)

Common: `--environment <local|staging|production>`, `--actor-member-id <uuid>`, `--correlation-id <uuid>`. UUIDs are versions 1 to 5. Digests are `sha256:` followed by 64 lowercase hex characters. Timestamps are ISO 8601 with `Z` or a numeric offset. Reasons are 1 to 500 characters with no leading or trailing space.

| Operation           | Flags beyond the common three                                                                                                                                                                                                                       |
| ------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `record-capability` | `--provider-connection-id <uuid>`, `--provider-workspace-key <key, 1 to 200 chars>`, `--provider-credential-digest <digest>`, `--evidence-digest <digest>`, `--observed-at <timestamp>`, `--valid-until <timestamp-or-never>` (nine flags in total) |
| `authorize`         | `--capability-evidence-id <uuid>`, `--reason <text>`, `--valid-from <timestamp>`, `--valid-until <timestamp-or-never>`, `--idempotency-key <uuid>` (eight in total)                                                                                 |
| `revoke`            | `--authorization-id <uuid>`, `--reason <text>`, `--idempotency-key <uuid>` (six in total)                                                                                                                                                           |

`record-capability` records the fixed required capability set in the script (counting, reset time zone, reopen of unfinished positions, same-day counter preservation, seven-zero-day restart, stale-control fencing, unattended-window expiry). Edit the set only with a reviewed code change.

Use the literal `never` for explicitly approved non-expiring evidence or authorization.
The flag remains mandatory; omitted, blank, `null`, and `infinity` values are rejected.
For the production JSON request, use `"validUntil": "never"`, not JSON null.
Non-expiring authorization requires non-expiring evidence. Finite evidence and
authorization keep their ninety-day and thirty-day limits, respectively. Existing
records retain their expiry; record a new reviewed evidence decision and a new
authorization rather than modifying an immutable ledger row. Revocation and
credential/workspace binding still apply to non-expiring approval.

## Steps

1. Check the preflight in `guardrails.md` (target verification). Ask for approval with the exact command. Example shape, placeholders only: (approval: EXPLICIT for staging and production)
   `pnpm sending-release:authority record-capability --environment staging --provider-connection-id <uuid> --provider-workspace-key <workspace-key> --provider-credential-digest <sha256:hex> --evidence-digest <sha256:hex> --observed-at <timestamp> --valid-until <timestamp-or-never> --actor-member-id <uuid> --correlation-id <uuid>`
2. Success prints one JSON line: operation, outcome (`recorded` or `replayed`) and `evidenceId`. Keep the id. Do not query the ledgers through the owner connection. (approval: none)
3. Authorize against that evidence: (approval: EXPLICIT)
   `pnpm sending-release:authority authorize --environment staging --capability-evidence-id <evidence-id> --actor-member-id <uuid> --reason <reason> --valid-from <timestamp> --valid-until <timestamp-or-never> --idempotency-key <uuid> --correlation-id <uuid>`
   Outcome `authorized` or `replayed`, with `authorizationId`. Authorization alone opens no gate. The runtime gates and a bounded real send remain separately approved.
4. Revoke to stop future admissions: (approval: EXPLICIT)
   `pnpm sending-release:authority revoke --environment staging --authorization-id <authorization-id> --actor-member-id <uuid> --reason <reason> --idempotency-key <uuid> --correlation-id <uuid>`
   Outcome `revoked` or `replayed`, with `revocationId`. A committed revocation blocks future admissions. An effect already admitted or in flight is handled by the provider stop and readback procedures.
5. Reuse the same `--idempotency-key` to retry a lost response. A replay returns the original id. Use a fresh key only for a genuinely new decision.

## Production workflow inputs

Select an immutable `release-candidate/<full-source-sha>` branch containing the
reviewed workflow. The branch must point to that exact merged commit; do not move
an existing candidate or broaden the production environment branch policy. Then
select `verify-credential`, `record-capability`, `authorize` or `revoke` and confirm the production
project reference. `request_json` is an exact JSON object with camelCase fields:

- Verify credential: only `providerWorkspaceKey`, a UUID.
- Common to the three ledger operations: `actorMemberId`, `correlationId`.
- Record: `providerConnectionId`, `providerWorkspaceKey`, `providerCredentialDigest`,
  `evidenceDigest`, `observedAt`, `validUntil`.
- Authorize: `capabilityEvidenceId`, `reason`, `validFrom`, `validUntil`, `idempotencyKey`.
- Revoke: `authorizationId`, `reason`, `idempotencyKey`.

`verify-credential` uses the protected workflow's configured Instantly key for a
single bounded GET of the current workspace. It refuses a workspace mismatch and
retains `production-sending-credential-binding` as a one-day workflow artifact.
The receipt contains `schemaVersion`, `providerWorkspaceKey`,
`providerCredentialDigest` and `observedAt`; the credential and provider response
are never retained or printed. Keep the receipt private and review the successful
run and source commit before using its digest. This is identity evidence only:
it performs no database operation, creates no capability evidence or authorization,
and sends no email. It does not prove that tests run with another credential ran
with the production credential, even if both belong to the same workspace. Keep
that distinction in the reviewed capability evidence. It uses the same source,
target, successful-main and release-lane checks as the positive ledger operations.

For recording, `reviewed_capability_evidence` must be true and the supplied
credential digest must match the workflow's configured credential. Attest only
when all seven capabilities have reviewed evidence for this connection. A scoped
trial is not general-policy evidence. Recording facts does not perform sending
verification, open gates or launch a campaign. Keep the verified
proof behind `evidenceDigest` in the reviewed release record. Check every launched
campaign sharing the connection before granting general authority.

## Verification

Each ledger invocation prints one JSON line with the expected outcome and id.
Credential verification prints only the operation and `verified` outcome; the
binding is in its private artifact. Workflows `/api/ready` still reports the gate
booleans as intended. An admission attempt after revocation fails closed (covered
locally by the effect-admission concurrency test).

## Rollback

Records are append-only and are not deleted. Undo an authorization with `revoke`. Undo a gate with its own approved release.

## Evidence to record

Operation, outcome, the generated id, correlation id, environment, the approver, and the validity window. No digests of credentials beyond what the ledger already holds, no workspace key, no Member email.

## Drift notes

- changed: the old doc named ticket-style labels (SND-20A, SND-20B) for these ledgers. Use the command and file names above.
- The general CLI prints `Sending release authority operation failed.` (exit 1) or usage text (exit 2). The production wrapper prints `Production sending authority operation failed. stage=<stage>` (exit 1). Its stage is one of `request-validation`, `evidence-review`, `credential-presence`, `credential-binding`, `runtime-config`, `database-operation` or `receipt-output`; request fields, configuration values and caught errors are never printed.
