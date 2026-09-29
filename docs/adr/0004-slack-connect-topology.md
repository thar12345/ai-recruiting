# ADR 0004: One Provena-workspace Slack app serves Slack Connect channels

- **Status:** Accepted with a pre-launch compatibility gate
- **Date:** August 27, 2026
- **Decision owners:** Provena product and engineering

## Context

The PRD requires candidate cards, interactive Approve/Pass actions, required Pass feedback, and thread synchronization in Slack Connect while avoiding a client-side app installation. Slack Connect introduces cross-workspace identity and authorization behavior that must be tested with real external users.

## Decision

V1 uses one Provena-owned Slack app installed only in Provena's workspace. Its bot is invited to each Company's Slack Connect channel. Production Events API and Interactivity Request URLs both target `POST /api/slack/events` in `apps/web`; Socket Mode is not used. Clients do not install the app and Provena does not implement Slack OAuth/install routes or multi-workspace OAuth in V1.

The app:

- posts and updates candidate cards with the Provena-workspace bot token;
- accepts actions by external users only when the channel, Company, Role, Submission, and Slack actor mapping pass authorization;
- opens a confirmation modal with an optional note for Approve and a required-feedback modal for Pass;
- receives thread messages from the shared channel and stores their Slack references and normalized transcript;
- treats workspace, enterprise, channel, actor, message timestamp, and thread timestamp as separate opaque identifiers.

Before pilot launch, a two-workspace Slack Connect test must prove external-user button actions, modal open/submission, thread events, message updates, deduplication, and bot visibility. If any required behavior fails, stop launch and revise this ADR. The only accepted fallback is a client-workspace installation with OAuth; Socket Mode is not a fallback unless HTTPS delivery itself is proven impossible.

## Consequences

- Client onboarding is inviting the existing bot to the shared channel, not installing software.
- One installation token is stored in Supabase Vault; the signing secret remains a web deployment secret.
- The schema remains installation-aware so a later multi-install model is additive.
- Slack is a client surface, never the canonical Candidate pipeline.

## Verification

The compatibility test and expected payload fixtures are committed before the first live client. Each button uses its short-lived `trigger_id` to open the required modal synchronously. Every button and view submission is acknowledged within three seconds; durable acceptance targets one second.

See [Inngest and Integration Contracts](../INNGEST_AND_INTEGRATION_CONTRACTS.md).

As of September 23, 2026, the checked default-off implementation has
provider-free tests for signed ingress, decisions, card updates and thread
capture. The isolated HG-1 sandbox recorded channel creation and connection,
bot removal/recovery, gate-off behavior and replacement in the later dated
[progress entries](../plans/slack/handoff/PROGRESS.md); the Warp-side
add-person invitation remains unverified. HG-2/HG-3 and the complete
two-workspace interaction gate remain open. This ADR's pre-launch gate has
**not** passed; hosted activation and a real client connection require a later
recorded decision.
