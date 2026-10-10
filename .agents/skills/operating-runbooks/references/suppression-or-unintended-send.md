# Runbook: suppression or unintended-send incident, and unintended domain orders

Hosted. Read `guardrails.md` first. Treat a send after a newer suppression, a send from a non-warmed mailbox, or a send outside an explicit publication as critical. Safety first: if suppression, warmup, authorization or duplicate-send correctness is uncertain, pause.

Contents: trigger, steps, domain-order sub-procedure, verification, rollback, evidence, drift.

## Trigger

A message went out after a suppression, from an unapproved mailbox or outside a publication; a stop is unconfirmed (`enrollment_stop_unconfirmed:<transition id>` task); or a paid order was placed that nobody intended.

## Preconditions

- Gates (`.env.example`): `INSTANTLY_PROVIDER_EXECUTION_ENABLED`, `SENDING_RELEASE_ENABLED`, `SND06_INACTIVE_CAMPAIGN_ENABLED`, `TRIAGE_REPLY_SEND_ENABLED`. Clearing the first closes every outbound Instantly path.
- Suppression writes go through `private.apply_company_suppression`; stops through `stop-enrollment-v1` (`apps/workflows/src/inngest/stop-enrollment.ts`).

## Steps

1. Pause all outbound provider-command claims for the affected Company. If scope is uncertain, pause all outbound work: clear `INSTANTLY_PROVIDER_EXECUTION_ENABLED` and `SENDING_RELEASE_ENABLED`, release workflows and web. Revoke scoped or release authority if it is in play (`sending-release-authority.md`). (approval: EXPLICIT)
2. Stop or remove affected provider enrollments through the provider API or the product stop controls. If no reliable endpoint exists, stop manually in the provider console and record it. (approval: EXPLICIT, provider account change)
3. Confirm from canonical PostgreSQL: suppression and event timestamps, safety-check receipt, provider request and receipt, campaign membership, idempotency key. (approval: EXPLICIT, hosted read)
4. Do not delete evidence. Record an Audit Event and isolate the faulty path. (approval: EXPLICIT)
5. Correct data with an application repair command, never table edits. Add a regression fixture and test (`debugging-with-evidence`, `adding-a-feature-slice`). (approval: none for code, EXPLICIT to run hosted)
6. Product and security decide notification obligations. Resume only after a synthetic suppressed Candidate is blocked at both the surface check and the send check. (approval: EXPLICIT)

## Sub-procedure: unintended or unsettled domain order

`provision-role-sending-v1` (`apps/workflows/src/inngest/provision-role-sending.ts`) places paid, irreversible Instantly orders: a done-for-you domain with mailboxes on `provena/role-sending.setup.requested.v1`, and one extra mailbox on `provena/role-sending.mailbox.requested.v1`. Each order is one provider effect (`instantly_dfy_order`, `instantly_extra_accounts_order`) keyed on the outbox event, so a redispatch replays the effect rather than ordering again.

1. Stop ordering: clear `INSTANTLY_PROVIDER_EXECUTION_ENABLED` and release workflows. Narrower: pause `provision-role-sending-v1` in the Inngest dashboard. Events keep queuing; domains stay `requested` and mailboxes `not_started`. Removing `INSTANTLY_API_KEY` also stops orders but every queued event then fails closed as `provider_not_configured` and must be retired and retried by hand. (approval: EXPLICIT)
2. An ambiguous order (lost response the order list could not settle) is a `provider_failure` task with dedupe key `provider_effect:instantly_dfy_order:<outbox event id>` (or `instantly_extra_accounts_order`). Its `app.idempotency_records` row stays `processing` with `response_json ->> 'state' = 'ambiguous'`. The function does not retry it. List the workspace's ordered domains or accounts in Instantly. If the order is there, the next `reconcile-provider-v1` run observes its accounts and moves the domain to `provisioning`; replaying the run from the Inngest dashboard then records the mapping without ordering again. If it is not there, release the claim as the worker with `private.release_provider_effect(scope, idempotency_key)` from the task's row, replay the run, and resolve the task. (approval: EXPLICIT, hosted SQL, two-person)
3. An order that went through cannot be undone from Provena. Cancel it in the Instantly workspace, retire the domain or mailbox row so sync stops observing it, and record what was cancelled in an Audit Event. Never edit `app.sending_domains.status` past `failed` for a domain the provider still holds. (approval: EXPLICIT, provider account change)
4. A run that ended `blocked` (mailbox count outside the ceiling, or a mailbox added to a domain not yet ordered) placed nothing and raised a task. Fix the rows through the product, then redispatch the event. (approval: EXPLICIT)
5. Confirm `app.provider_object_mappings` has one `dfy_domain` row per ordered domain, no open task remains for the event, and the next reconciliation reports the expected mailboxes.

## Verification

A synthetic suppressed Candidate is blocked at surface and send; no new send after the suppression timestamp; stops reach `done` or an open task names why not; domain and mailbox state match the provider.

## Rollback

Re-open gates one at a time, each with its own approval, only after verification. Never roll back by deleting provider receipts or Audit Events.

## Evidence to record

Severity, affected Company and mailbox ids, suppression and send timestamps, provider request and receipt ids, idempotency key, tasks opened and resolved, gate states, who approved each step. No recipient addresses or message bodies.

## Drift notes

- removed: the HeyReach manual stop. The tree has a HeyReach file export only (`packages/database/src/heyreach-export-repository.ts`) and no HeyReach provider adapter (`packages/integrations/src/outreach/` holds `crust` and `instantly`). Use the Instantly stop controls and console.
- verify before use: `private.release_provider_effect(text, text)` still exists (`supabase/migrations/20260903022653_provider_effect_store.sql`); a fenced variant `release_provider_effect_fenced` exists for control-owned effects.
