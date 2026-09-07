# Understanding briefs — outreach machine (verified against main 5f00f87, 2026-09-05)

Read these before planning Publish, Contact Enrichment or Sending. They are
evidence of current behaviour, not intent; the PRD, `docs/plans/campaign-sequences/`
and the product owner's decisions are authority for intent.

| Brief                                  | Covers                                                                                                                                                                       |
| -------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `sending-infrastructure.md`            | domains, mailboxes, Instantly adapter (9 SDK calls), provisioning + reconcile workers, launch gate, cap policy, extension points                                             |
| `campaigns-and-sequences.md`           | campaign/version/step model, drafting worker, client review, pause/resume, Launch card, copy hand-off shape                                                                  |
| `candidates-suppression-enrichment.md` | people/candidacies/pipeline states, Ready pool, memberships/enrollments/enrichment_attempts/contact_methods (precreated, unwritten), suppression, absent Crust/Clay/HeyReach |
| `platform-conventions.md`              | how a slice is built here: private.* functions, outbox + Inngest lanes, adapters, ai/job runs, web Server Actions, plan folder shape                                         |
| `prd-screens-and-gaps.md`              | verbatim PRD requirements per project, wireframes, vendor readiness, coverage table, 30+ ambiguities                                                                         |

## Consolidated picture

- Publish (A): NOT BUILT. Tables `campaign_publication_batches`, `campaign_memberships`
  (`pending_enrichment|email_eligible|linkedin_only|blocked`), `exports`/`export_rows` are
  precreated and unwritten. `private.launch_campaign` already has a `published_members`
  gate + Launch-card row that can never pass today. Ready pool = `candidacies` where
  `current_pipeline_state='cpl_approved'` (`candidacies_ready_pool_idx`); review queue is
  fixture-backed so no live rows reach it yet. `transition_candidate` exists, no caller.
- Contact Enrichment (B): NOT BUILT. `enrichment_attempts` (per-membership paid-call ledger)
  and `contact_methods` exist; `ContactEnrichmentPort` exists; no Crust/Clay adapter, no
  verification vendor, no `provider_connections` row for crust. Crust Contact Enrich is
  documented Enterprise-only.
- Sending (C): infrastructure LIVE (order, warm-up sync, hard gate, connection card; pilot
  order not yet placed). Nothing from campaign/lead push onward: `OutreachSendPort`,
  `ReplySyncPort`, `webhook_inbox`, `sequence_enrollments`, `sequence_step_executions`,
  `message_delivery_events` exist with no adapter/function/route. Instantly send/webhook
  behaviour is documented, never observed (spike P4 never ran). Instantly has no
  idempotency key → every mutation via `executeProviderEffect`/`claim_provider_effect`,
  reconcile-by-listing. Cap `sending_policy.inbox_daily_send_cap` is never written to Instantly.
- Suppression: manual add/read live on Company page; revoke has no UI; surface-time and
  send-time checks, triggered suppression (bounce/unsubscribe/not-interested), CSV import
  absent. No normal form for email / LinkedIn URL → exact join misses seed rows.

## Known doc drift (fix alongside, not before)

AGENTS.md: says three dispatcher lanes (four with A4); omits live campaign/copy-drafting slice;
claims suppression revoke is wired. `outbox-events.ts` comment says provision worker absent.
`campaign-sequences/requirements.md`+`screens.md` still say Draft. Sending plan says setup
creates a first version (no longer). TYPESCRIPT_ARCHITECTURE cites react-hook-form (absent).
