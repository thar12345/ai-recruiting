#!/usr/bin/env bash
set -euo pipefail
cd apps/web

run_selected() {
  local config="$1" file="$2" pattern="$3" label="$4"
  local listing
  listing="$(pnpm exec playwright test --config="$config" "$file" --grep="$pattern" --list)"
  printf '%s\n' "$listing"
  if ! grep -Eq 'Total: [1-9][0-9]* tests?' <<< "$listing"; then
    echo "Empty smoke selection: $label" >&2
    exit 1
  fi
  printf -- '- %s: %s\n' "$label" "$(grep -E 'Total: [0-9]+ tests?' <<< "$listing" | tail -1)" >> "${GITHUB_STEP_SUMMARY:-/dev/null}"
  mkdir -p test-results/timings
  PLAYWRIGHT_JSON_OUTPUT_FILE="test-results/timings/${label// /-}.json" \
    pnpm exec playwright test --config="$config" "$file" --grep="$pattern" --retries=0 --reporter=github,json
}

case "${1:-}" in
  production)
    run_selected playwright.config.ts e2e/auth.spec.ts 'fails a revoked Member closed on the next request|login is exactly the product mark and one Google action on desktop|submits a waitlist signup from the public home|opens the public privacy policy from the home footer on desktop' 'Auth and keyboard access'
    run_selected playwright.config.ts e2e/app.spec.ts 'opens the chat from the signed-in home|renders the accessible roles workspace' 'Signed-in home'
    run_selected playwright.config.ts e2e/roles-dashboard.spec.ts 'persists pasted and uploaded transcript versions through the private intake boundary' 'Persisted Role'
    run_selected playwright.config.ts e2e/roles-dashboard.spec.ts 'imports client DNC CSV into the Company list at 320px' 'CSV suppression intake'
    run_selected playwright.config.ts e2e/company-brain.spec.ts 'shows eight research sections as readable bullets on desktop and mobile' 'Eight section Company Brain'
    run_selected playwright.config.ts e2e/company-suppression.spec.ts 'adds a person from the modal and keeps the list searchable' 'Suppression'
    run_selected playwright.config.ts e2e/chat-turn.spec.ts 'sends a message, streams the reply and keeps it after a reload' 'Agent chat'
    run_selected playwright.config.ts e2e/chat-sourcing-journey.spec.ts 'takes a Member from home to a confirmed search with a live status card' 'Chat sourcing journey'
    run_selected playwright.config.ts e2e/chat-sourcing-rollout.spec.ts 'is a landing with no composer, and keeps Calibration' 'Sourcing landing'
    run_selected playwright.config.ts e2e/sourcing-calibration.spec.ts 'labels a sampled profile from the Calibration card and stores independent labels' 'Calibration labels'
    run_selected playwright.config.ts e2e/outreach-members.spec.ts 'pages 101 members in protected batch/severity/name order and retains saved exclusions after dismissal' 'Members and retired CSV routes'
    run_selected playwright.config.ts e2e/outreach-publish.spec.ts 'publishes the chosen candidate, shows the stored batch and survives a reload' 'Publish eligibility'
    run_selected playwright.config.ts e2e/outreach-sending.spec.ts 'records a domain order without contacting a provider|renders the warmed state and still blocks on the other gates|reports Provena.s cap without offering a control' 'Sending capacity'
    run_selected playwright.config.ts e2e/candidate-stages.spec.ts 'records the stages and a final outcome from the Candidates tab and survives a reload' 'Candidate stages'
    run_selected playwright.config.ts e2e/client-mailbox.spec.ts 'connects a company inbox without starting outreach at 320px$|reuses, transfers and disconnects a company inbox at 320px$' 'Client mailbox connection and reuse'
    run_selected playwright.config.ts e2e/booking-sync-calendly.spec.ts 'at (1440|375)px$' 'Calendly connect'
    run_selected playwright.config.ts e2e/booking-sync-connect.spec.ts 'with Calendly live is offered only a Calendly reconnect' 'Booking provider reconnect'
    run_selected playwright.config.ts e2e/booking-sync-calendly-link.spec.ts 'warns about a Calendly link that is not the hiring manager.s own at (1440|375)px$' 'Calendly link ownership'
    run_selected playwright.config.ts e2e/company-domain-sending.spec.ts 'two roles reuse one company domain and retain exclusive inboxes' 'Shared company domain'
    run_selected playwright.config.ts e2e/role-archive.spec.ts 'archives a Role after confirmation, frees its mailboxes and renders it archived' 'Role archive'
    run_selected playwright.config.ts e2e/outreach-archived-stop.spec.ts 'confirms an archived Role.s provider stop only from a recent Instantly readback' 'Archived Role stop confirmation'
    run_selected playwright.config.ts e2e/chat-sourcing-search.spec.ts 'confirms a compensation override for this search at (1280|390)px' 'Compensation proposal'
    run_selected playwright.config.ts e2e/chat-pack-panel.spec.ts 'shows estimates and reveals above-budget candidates at (1440|390)px' 'Compensation review'
    run_selected playwright.config.ts e2e/autonomous-sourcing-review.spec.ts 'refreshes a pending compensation estimate without withdrawing the current candidate at (1280|390)px' 'Autonomous compensation review'
    run_selected playwright.config.ts e2e/v2-shell.spec.ts 'v2 shell' 'UI refresh shell'
    ;;
  gates)
    run_selected playwright.sending-release.config.ts e2e/campaign-release-admission.spec.ts 'admits an exact-1 browser launch only into PostgreSQL and the outbox|shows missing candidate names before launch without creating sending intent|blocks missing sending approval before launch and on a forced submission' 'Provider-free launch admission'
    run_selected playwright.triage.config.ts e2e/triage-inbox.spec.ts 'relabels with a note, tags an alternate address and classifies again|renders flattened replies and pending sent content at (1440|390)px' 'Persisted Triage action'
    run_selected playwright.triage.config.ts e2e/triage-decisions.spec.ts 'refreshes the badge after handling an automatically selected reply' 'Triage badge refresh'
    ;;
  *) echo 'Expected production or gates' >&2; exit 2 ;;
esac
