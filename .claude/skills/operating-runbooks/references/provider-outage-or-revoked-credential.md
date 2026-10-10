# Runbook: provider outage or revoked credential

Hosted. Read `guardrails.md` first. Providers: Instantly (sending), OpenAI (drafting, Brain extraction, classification), Crust (contact enrichment and sourcing), Slack (`slack-degradation.md`). For adapter changes use `adding-a-provider-adapter`.

Contents: trigger, preconditions, steps, six sub-procedures, verification, rollback, evidence, drift.

## Trigger

A provider connection reads `degraded` or `disconnected`, a provider returns 401 or 403, a run fails with a `provider_*` safe code, or a provider status page reports an incident.

## Preconditions

- Gate names: `INSTANTLY_PROVIDER_EXECUTION_ENABLED` (exact `1` permits any outbound Instantly adapter), `SENDING_RELEASE_ENABLED`, `SND06_INACTIVE_CAMPAIGN_ENABLED`, `CONTACT_ENRICHMENT_ENABLED`, `TRIAGE_CLASSIFIER_ENABLED`, `TRIAGE_REPLY_SEND_ENABLED`. Blank or absent closes each (`.env.example`). `GET /api/ready` on workflows reports the gate booleans.
- Credentials are workflows-only secrets: `INSTANTLY_API_KEY`, `OPENAI_API_KEY`, `CRUSTDATA_API_KEY`. Never paste one into a log, report or database JSON.

## Steps

1. Mark only the affected connection degraded and stop its new commands and poll cursor. For Instantly, clear `INSTANTLY_PROVIDER_EXECUTION_ENABLED` in the GitHub environment and release the workflows app. Every outbound Instantly composition then becomes unavailable even though the secret stays installed. (approval: EXPLICIT, gate change and release)
2. Read the connection state. `reconcile-provider-v1` runs every 15 minutes and writes the global Instantly row in `app.provider_connections`: `connected` on success, `degraded` with the error code on a rate limit or transient failure, `disconnected` on a refused key or undecidable answer. A `disconnected` probe ends the run before any mailbox is read. Without the gate or key the row reads `disconnected` with `provider_not_configured`. `last_health_check_at` and `last_error_code` are the last probe. (approval: EXPLICIT, hosted read)
3. Preserve queued work and the safe user-visible status. Do not retry an authorization failure. A rejected key is recorded, not retried inside the run. (approval: none)
4. Check provider status, plan, quota and the last successful receipt or cursor. (approval: EXPLICIT, provider console read)
5. Rotate or re-authorize through the secret store (`leaked-credential.md`). For `INSTANTLY_API_KEY`: issue a new key in the Instantly workspace, replace the `staging` (and when live, `production`) GitHub environment secret, release workflows. The row stays `disconnected` until that release runs. (approval: EXPLICIT, provider account change)
6. Run a no-side-effect probe: invoke `reconcile-provider-v1` once from the Inngest dashboard. Success shows `probed: 1` and the row back at `connected`. Then one synthetic idempotent action. (approval: EXPLICIT)
7. Reconcile overlapping time windows before restoring normal concurrency. Effects the reconciler cannot settle become `provider_failure` operator tasks with dedupe key `provider_effect:<effect>:<mailbox id>`; their claims stay held until a person resolves them. Resolve through the product control, never by editing `app.operator_tasks`. (approval: EXPLICIT)

## Sub-procedure: release batch proven not dispatched

Use only when the adapter returned its typed `not_dispatched` result, proving the exact leads-add request did not cross transport (`packages/application/src/sending/ordered-leads-add.ts`, `release-port.ts`). A timeout, thrown error, missing or partial response, or unknown settlement is ambiguous and stays on the reconciliation path.

1. Confirm the stored control request, owner and effect generations, batch UUID, provider campaign and mailbox are the exact claimed operation. An empty provider listing is not proof. (approval: EXPLICIT, hosted read)
2. Let `release-sends-v1` (`apps/workflows/src/inngest/release-sends.ts`) invoke the protected terminal settlement. It fails the batch and effect and marks unresolved members `not_dispatched`. It does not halt the mailbox or disconnect the provider.
3. Verify the batch is terminal and the original ledger day's `released_count` and available capacity did not decrease. Never edit or decrement ledger rows.
4. Verify only still-eligible, unsuppressed memberships returned to the release queue. A concurrent suppression or invalidated contact must win; do not repair it.
5. Do not retry the failed batch or its effect key. Same-day release is refused. On a later authorized ledger day the ordinary sweep may create one new batch with exact predecessor lineage and the original address ownership.
6. If any provider lead, send, reply or contradictory dispatch evidence appears later, stop release for that mailbox, keep both histories and open an incident (`suppression-or-unintended-send.md`). Do not relabel the old result or merge enrollment rows.

## Sub-procedure: OpenAI safe failure classification

One sanitized classifier serves Role Brain, Company Brain and related adapters: `packages/integrations/src/openai-provider-failure.ts`. Without `OPENAI_API_KEY`, `draft-campaign-copy-v1` fails closed as `configuration_unavailable`.

| Safe code                        | Evidence                                                          | Action                                                                      |
| -------------------------------- | ----------------------------------------------------------------- | --------------------------------------------------------------------------- |
| `provider_authentication_failed` | HTTP 401 or `invalid_api_key`                                     | Terminal. Fix the workflows credential and project, then one exact retry.   |
| `provider_permission_denied`     | HTTP 403 or `permission_denied`                                   | Terminal. Fix project, model, tool, region or resource access.              |
| `provider_credits_exhausted`     | Allowlisted credit, spend or usage code                           | Terminal. Add credits or change the limit.                                  |
| `provider_rate_limited`          | Allowlisted `rate_limit_exceeded` or `slow_down`                  | Bounded retry. Follow backoff and reduce concurrency.                       |
| `provider_timeout`               | Timeout, abort or HTTP 408                                        | Bounded retry. Investigate persistent network or duration faults.           |
| `provider_unavailable`           | Connection failure, HTTP 409 or 5xx, `server_error`, overload     | Bounded retry. Check provider status before retrying a terminal job.        |
| `provider_incomplete`            | Fulfilled response reports incomplete                             | Terminal. Review output bounds and request compatibility.                   |
| `provider_refused`               | Structured refusal                                                | Terminal. Review the synthetic input and safety contract. Never store text. |
| `provider_unknown_failure`       | Missing metadata, unrecognized 429, HTTP 400 or 404, unknown code | Terminal. Review the pinned model, schema, entitlement and correlation id.  |

Only status and allowlisted machine codes enter the mapping. Provider messages, bodies, prompts, outputs, credentials and refusal text never reach returned failures, logs, audits or UI. A bare HTTP 429 does not authorize retry: billing and spend 429s need an account change.

## Sub-procedure: Role Brain extraction contract

- Each job pins prompt version 1 and its persisted schema. The provider projection removes `uniqueItems` (unsupported by Structured Outputs) and nothing else; runtime Zod validation and grounding still reject empty, duplicate, excessive and out-of-range evidence. A projection change must never rewrite an existing prompt version or job pin (`shipping-a-prompt-version`).
- Request shape (`packages/integrations/src/role-brain/openai-role-brain.ts`): one foreground non-streaming call, no tools, `store: false`, 8,000 output tokens, 30-second timeout, zero SDK retries; the full stored transcript is passed in.
- Weekly diff comparison uses the same settings. Completion may only create a reviewable or explicit no-change change set. Member decisions and apply are separate protected commands. If a Brain edit wins after claim, completion marks the change set stale without proposals or pointer changes.
- Claims expire after 120 seconds. `stale_superseded` (newer transcript won) and `claim_lease_expired` (token can no longer complete) are recovered with the Role Brain Retry control, once. It locks the active Member, Role, Company, Brain, transcript, prompt and old job, retires the old Job and AI Run, and persists one fresh request. Six lineage-linked attempts are the hard limit (`supabase/migrations/20260904180000_recover_role_brain_generation.sql`). Never edit timestamps, clear claim tokens, replay an old completion or mark rows successful.
- Rollback: pause the Role Brain dispatcher and generator before applying a compatible forward runtime, because that revision advances the runtime floor.
- A live canary call is paid and separately authorized. Record only model, prompt and schema hashes, safe outcome, duration and token counts, never transcript or output. Route to `running-ai-evals`.

## Sub-procedure: sending release authority and effect admission

Provider-mutating Campaign activation, leads add and individual lead Resume each need an admission against the exact current authority generation, unexpired evidence, the live provider account, workspace and credential digest, and the exact claimed control and effect (`apps/workflows/src/lib/sending-release-admission.ts`). Default composition is unavailable and fails closed. A definite retry of the same immutable effect replays the original admission; it does not grant fresh permission. Keep ambiguous effects on the readback path and seek no new admission while the outcome is unknown. A committed revocation blocks future admissions but not an effect already in flight. Recording and revoking authority is `sending-release-authority.md`.

## Sub-procedure: contact enrichment ledger recovery

- Recovery exports enrichment work, immutable attempts and the singleton call gate with permits and cooldown. The gate is created lazily after locking and never seeded over restored evidence. `enrichment_policy` is migration-recreated, so restore reinstates the checked defaults. Re-review policy tuning and a proven credit price and currency before activation. Missing price is unknown cost, never zero.
- A rollback needs a compatible forward runtime with work and effect history preserved, not a lowered floor or deleted attempts. Old runtimes fail readiness once the floor advances.
- Admission needs the strict `provider_connections.config_json.contactEnrichmentAdmissionV1` proof (`packages/application/src/enrichment-connection.ts`): explicit endpoint, personal-email and per-address-status grants, observed and expiry times, lifetime at most 45 minutes. It is cleared after incomplete, failed or billed discovery. Unknown credits stay null; known zero credits hold work; known zero requests per minute wait without a call.
- If admission fails on a healthy account, confirm `reconcile-provider-v1` is running and read the Crust connection's `contactEnrichmentDiscoveryV1` phase and `crustAccountObservationV1.expiresAt`. Keep revoked state and unrelated connection config. Restoring a proof grants no release or live-call authority.

## Sub-procedure: company brain compatibility and safe-state triage

- Adapter (`packages/integrations/src/company-brain/openai-company-brain.ts`): one foreground non-streaming Responses call, `tool_choice: "required"`, `store: false`, no SDK retry, 30-second timeout, at most four tool calls, at most 4,000 output tokens. Grounding accepts a fact only when every cited URL is in the completed provider source set.
- Live fixture: a public nonsensitive identity with no client, candidate, Member, contact or personal data, expected to support only a `what_they_do` fact. Offline `.example` fixtures cover ambiguity and honest-unknown only. A live call needs separate approval.
- Triage by the persisted safe code and correlation, job and run ids. Never expose prompt, output, search bodies or raw errors:

  | Category                                             | Response                                                                                                   |
  | ---------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
  | Configuration, authentication, permission, credits   | Do not retry repeatedly. Fix credential, entitlement or spend, probe without side effects, one Retry.      |
  | Rate limit, timeout, provider unavailable            | Let bounded retry run; lower concurrency. After exhaustion, wait for stability, then the exact Retry.      |
  | Refusal, incomplete, invalid output or sources       | Keep the failed run and current Brain. Ship a forward correction. Never accept or hand-repair content.     |
  | Dispatch dead letter or delayed start                | Restore Inngest and registry health, check the singleton lane and leases, use the protected recovery path. |
  | Stale result after an edit                           | Nothing to repair. The human version won.                                                                  |
  | All-human, no eligible sections, canonical no-change | No retry. This is the intended outcome.                                                                    |

- To stop new Company research: pause `generate-company-brain-v1`, then `dispatch-a3-company-brain-outbox-v1`, in the affected Inngest environment. Intent and leases stay. For a deployment correction remove the generator, dispatcher and web mutation controls together in a forward release.
- Manual retries and automatic recovery create a new outbox row whose `causation_id` and payload `causationId` name the prior outbox UUID. Preserve that lineage. Old failed rows stay as evidence.

## Verification

Connection row reads `connected`; a synthetic action succeeds; oldest outbox age falls; no mailbox is touched while `disconnected`; operator tasks are resolved through their controls.

## Rollback

Re-clear the execution gate and release again. Restore the previous secret only if the new one is the cause. Resume paused functions one lane at a time.

## Evidence to record

Connection row status and error code, probe run id, gate states, rotation time, safe codes seen, counts of held, released and `not_dispatched` members. No keys, prompts, outputs or addresses.

## Drift notes

- removed: dated provider model-contract statements. Read the pinned model and request settings from the adapter source instead.
- removed: the `account_stale` admission code name no longer appears in the tree.
- changed: invoking `reconcile-provider-v1` is a dashboard action; see `outbox-inbox-backlog.md` drift note.
