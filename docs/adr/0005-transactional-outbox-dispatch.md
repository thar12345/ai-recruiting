# ADR 0005: Best-effort wake plus one-minute outbox sweep

- **Status:** Accepted
- **Date:** August 27, 2026
- **Decision owners:** Provena engineering

## Context

Database commits and event publication cannot be one atomic transaction. Publishing only in the web request can lose work after commit; polling alone adds unnecessary latency to Slack and Triage actions.

## Decision

Every external side effect is represented by an `app.outbox_events` row committed with the business transaction. After commit, a web request schedules a best-effort Inngest send of `provena/outbox.scan.requested.v1` through Next.js `after()`; workflow code performs the equivalent in a separate post-transaction step. The event contains only the outbox row ID and correlation metadata. Failure to send this wake does not fail or roll back the committed command.

An independent Inngest cron invokes the same dispatcher every minute. The dispatcher:

1. claims up to 50 eligible rows through `private.claim_outbox_events(...)` using `FOR UPDATE SKIP LOCKED` and a five-minute lease; the claim takes the caller's registry list of event names and validates its shape (a non-empty set of distinct `provena/<name>.vN` names) instead of holding an allowlist of its own, and publication and failure are guarded by the claim token, `processing` status, and live lease rather than by that list;
2. maps each stored event type and schema version to a runtime-validated Inngest event;
3. sends with the outbox UUID as the event ID/idempotency identity; Inngest's 24-hour event-ID dedupe is helpful but not authoritative;
4. marks publication only when the matching claim token is still held;
5. retries expired claims with domain-computed, database-enforced delays of 5 seconds, 30 seconds, 2 minutes, 10 minutes, 30 minutes, 2 hours, and 6 hours, using deterministic +/-20% jitter derived from the Outbox UUID;
6. dead-letters a row after its eighth failed publication attempt or 24 hours since first eligibility, whichever occurs first, and creates an operator task.

Consumers remain idempotent because a send can succeed while the publication update fails. Provider calls use a separate effect idempotency key derived from the outbox UUID and effect name.

## Consequences

- Normal interactive work starts promptly; lost wakes recover within approximately one minute.
- PostgreSQL, not Inngest, remains the durable handoff source of truth.
- The cron is not circular: Inngest schedules a dispatcher that reads PostgreSQL; no outbox event is required to start the scheduled scan.
- Outbox age and dead letters become launch-blocking operational signals.

## Verification

Integration tests simulate failure before wake, after Inngest acceptance, before publication marking, and during provider execution. In all cases the eventual effect occurs at most once semantically and no committed intent is lost.

See [Inngest and Integration Contracts](../INNGEST_AND_INTEGRATION_CONTRACTS.md).
