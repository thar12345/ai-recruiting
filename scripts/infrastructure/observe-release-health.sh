#!/usr/bin/env bash
set -euo pipefail
check=configuration
OBSERVATION_SAMPLE="$1"
trap 'printf "Release observation failed: check=%s\n" "$check" >&2' ERR
[[ "$OBSERVATION_SAMPLE" =~ ^[0-9]+$ ]]

check=canonical_readiness
test "${VERCEL_WEB_ORIGIN%/}" = "https://provena-web-staging.vercel.app"
test "${VERCEL_WORKFLOWS_ORIGIN%/}" = "https://provena-workflows-staging.vercel.app"
node --input-type=module -e '
  import {MAX_SCHEMA_REVISION, MINIMUM_RUNTIME_SCHEMA_REVISION, WEB_MIN_SCHEMA_REVISION, WORKER_MIN_SCHEMA_REVISION} from "./packages/database/src/schema-compatibility.ts";
  console.log(JSON.stringify({head: MAX_SCHEMA_REVISION, floor: MINIMUM_RUNTIME_SCHEMA_REVISION, web: WEB_MIN_SCHEMA_REVISION, worker: WORKER_MIN_SCHEMA_REVISION}));
' > "${RUNNER_TEMP}/contract.json"
for app in web workflows; do
  case "${app}" in
    web) origin="${VERCEL_WEB_ORIGIN%/}"; project="${VERCEL_WEB_PROJECT_ID}"; minimum="$(jq -r '.web' "${RUNNER_TEMP}/contract.json")" ;;
    workflows) origin="${VERCEL_WORKFLOWS_ORIGIN%/}"; project="${VERCEL_WORKFLOWS_PROJECT_ID}"; minimum="$(jq -r '.worker' "${RUNNER_TEMP}/contract.json")" ;;
  esac
  curl --fail --silent --show-error --connect-timeout 10 --max-time 30               --header "Authorization: Bearer ${VERCEL_TOKEN}"               "https://api.vercel.com/v13/deployments/${origin#https://}?teamId=${VERCEL_ORG_ID}"               --output "${RUNNER_TEMP}/deployment.json"
  jq --exit-status --arg sha "${GITHUB_SHA}" --arg project "${project}" --arg app "provena-${app}-staging" '
    .readyState == "READY" and .target == "production" and .projectId == $project and .name == $app and .meta.provenaReleaseSha == $sha
  ' "${RUNNER_TEMP}/deployment.json" > /dev/null
  curl --fail --silent --show-error --connect-timeout 10 --max-time 30 "${origin}/api/health" --output "${RUNNER_TEMP}/health.json"
  jq --exit-status '. == {status:"ok"}' "${RUNNER_TEMP}/health.json" > /dev/null
  curl --fail --silent --show-error --connect-timeout 10 --max-time 30               --header "Authorization: Bearer ${HEALTHCHECK_TOKEN}"               "${origin}/api/ready" --output "${RUNNER_TEMP}/ready.json"
  jq --exit-status --arg head "$(jq -r '.head' "${RUNNER_TEMP}/contract.json")"               --arg floor "$(jq -r '.floor' "${RUNNER_TEMP}/contract.json")" --arg minimum "${minimum}"               --arg sending "${SENDING_RELEASE_ENABLED}" --arg slack "${SLACK_CLIENT_APPROVAL_ENABLED}"               --arg instantly "${INSTANTLY_PROVIDER_EXECUTION_ENABLED}" --arg enrichment "${CONTACT_ENRICHMENT_ENABLED}"               --arg inactive "${SND06_INACTIVE_CAMPAIGN_ENABLED}" --arg app "${app}" '
    .status == "ready" and .schemaRevision == $head and .minimumRuntimeSchemaRevision == $floor and
    .runtimeMinimumSchemaRevision == $minimum and .runtimeMaximumSchemaRevision == $head and
    .sendingReleaseEnabled == ($sending == "1") and .slackClientApprovalEnabled == ($slack == "1") and
    ($app == "web" or (.instantlyProviderExecutionEnabled == ($instantly == "1") and
      .contactEnrichmentEnabled == ($enrichment == "1") and .snd06InactiveCampaignEnabled == ($inactive == "1")))
  ' "${RUNNER_TEMP}/ready.json" > /dev/null
done

check=inngest_registry
test "${INNGEST_ENVIRONMENT}" = "staging"
canonical_url="${VERCEL_WORKFLOWS_ORIGIN%/}/api/inngest"
app_file="${RUNNER_TEMP}/staging-inngest-app.json"
app_verified=false
for attempt in 1 2 3 4 5 6 7 8 9 10 11 12; do
  if curl --silent --show-error \
    --fail-with-body \
    --retry 3 \
    --retry-all-errors \
    --retry-delay 2 \
    --connect-timeout 10 \
    --max-time 30 \
    --header "Authorization: Bearer ${INNGEST_API_KEY}" \
    --output "${app_file}" \
    "https://api.inngest.com/v2/apps/provena-workflows" && \
    jq --exit-status \
      --arg app_version "${APP_VERSION}" \
      --arg url "${canonical_url}" '
      .data.id == "provena-workflows" and
      .data.functionCount == 132 and
      (.data.isArchived // false) == false and
      .data.latestSync.appVersion == $app_version and
      .data.latestSync.url == $url and
      (.data.latestSync.status == "success" or
        .data.latestSync.status == "duplicate")
    ' "${app_file}" > /dev/null; then
    app_verified=true
    break
  fi
  if [[ "${attempt}" != "12" ]]; then sleep 5; fi
done
test "${app_verified}" = true

functions_file="${RUNNER_TEMP}/staging-inngest-functions.json"
functions_verified=false
for attempt in 1 2 3 4 5 6 7 8 9 10 11 12; do
  if bash scripts/infrastructure/read-inngest-functions.sh provena-workflows "${functions_file}" && \
    jq --exit-status '
      (.data | length) == 132 and
      all(.data[]; .app.id == "provena-workflows") and
      all(.data[]; .slug == .id) and
      all(.data[]; (.isArchived // false) == false) and
      all(.data[]; (.isPaused // false) == false) and
      ([.data[].id] | sort) == [
    "accept-reply-v1",
    "accept-reply-v1-failure",
    "admit-linkedin-candidates-v1",
    "advance-autonomous-sourcing-personas-v1",
    "advance-autonomous-sourcing-v1",
    "backfill-market-headcount-v1",
    "backfill-market-headcount-v1-failure",
    "build-autonomous-sourcing-target-list-v1",
    "build-autonomous-sourcing-target-list-v1-failure",
    "build-context-brain-v1",
    "build-context-brain-v1-failure",
    "check-slack-channels-v1",
    "classify-reply-v1",
    "classify-reply-v1-failure",
    "compute-tenure-baselines-v1",
    "confirm-autonomous-sourcing-target-company-v1",
    "confirm-autonomous-sourcing-target-company-v1-failure",
    "connect-client-mailboxes-v1",
    "deliver-linkedin-actions-v1",
    "derive-person-career-facts-v1",
    "dispatch-a2-outbox-v1",
    "dispatch-a3-company-brain-outbox-v1",
    "dispatch-outbox-v1",
    "draft-campaign-copy-v1",
    "draft-campaign-copy-v1-failure",
    "draw-sourcing-label-samples-v1",
    "enqueue-due-company-brain-refreshes-v1",
    "enqueue-market-data-refresh-v1",
    "enqueue-market-news-research-v1",
    "enrich-campaign-member-v1",
    "enrich-campaign-member-v1-failure",
    "enrich-publication-v1",
    "enrol-autonomous-sourcing-roles-v1",
    "estimate-candidate-compensation-v1",
    "estimate-candidate-compensation-v1-failure",
    "evaluate-sourcing-run-v1",
    "evaluate-sourcing-run-v1-failure",
    "execute-provider-command-v1",
    "execute-provider-command-v1-failure",
    "execute-sourcing-run-v1",
    "execute-sourcing-run-v1-failure",
    "execute-sourcing-scan-v1",
    "execute-sourcing-scan-v1-failure",
    "extract-context-item-v1",
    "extract-context-item-v1-failure",
    "generate-company-brain-v1",
    "generate-company-brain-v1-failure",
    "generate-message-draft-v1",
    "generate-message-draft-v1-failure",
    "generate-role-brain-diff-v1",
    "generate-role-brain-diff-v1-failure",
    "generate-role-brain-v1",
    "generate-role-brain-v1-failure",
    "import-linkedin-profiles-v1",
    "import-linkedin-profiles-v1-failure",
    "infrastructure-canary",
    "invite-slack-channel-member-v1",
    "invite-slack-channel-member-v1-failure",
    "join-ready-sending-mailboxes-v1",
    "launch-campaign-v1",
    "launch-campaign-v1-failure",
    "notify-calcom-booking-v1",
    "notify-interested-reply-v1",
    "notify-interested-reply-v1-failure",
    "notify-landing-search-request-v1",
    "observe-linkedin-delivery-v1",
    "poll-linkedin-inbox-v1",
    "post-submission-card-v1",
    "prepare-linkedin-stage-v1",
    "process-calcom-inbox-v1",
    "process-linkedin-controls-v1",
    "process-slack-inbox-v1",
    "process-webhook-inbox-v1",
    "project-outcome-events-v1",
    "provision-role-sending-v1",
    "provision-slack-channel-v1",
    "provision-slack-channel-v1-failure",
    "raise-pending-client-chases-v1",
    "raise-unbooked-candidate-tasks-v1",
    "rank-role-target-companies-v1",
    "reconcile-calcom-bookings-v1",
    "reconcile-provider-v1",
    "reconcile-sending-v1",
    "recover-scoped-sending-stops-v1",
    "redact-agent-transcripts-v1",
    "redact-context-items-v1",
    "redact-filtered-profile-snapshots-v1",
    "redact-webhook-payloads-v1",
    "refresh-market-company-enrichment-v1",
    "refresh-market-company-v1",
    "refresh-market-company-v1-failure",
    "refresh-person-profile-v1",
    "refresh-talent-pool-v1",
    "release-sends-v1",
    "renew-google-calendar-channels-v1",
    "renew-sending-days-v1",
    "replay-autonomous-sourcing-fit-judgement-v1",
    "replay-autonomous-sourcing-fit-judgement-v1-failure",
    "replay-autonomous-sourcing-judgement-v1",
    "replay-autonomous-sourcing-judgement-v1-failure",
    "request-linkedin-enrollment-stage-v1",
    "rescore-sourcing-run-v1",
    "rescore-sourcing-run-v1-failure",
    "research-market-news-v1",
    "research-market-news-v1-failure",
    "respond-sourcing-chat-v1",
    "respond-sourcing-chat-v1-failure",
    "run-autonomous-sourcing-cycle-v1",
    "run-autonomous-sourcing-cycle-v1-failure",
    "run-autonomous-sourcing-persona-cycle-v1",
    "run-autonomous-sourcing-persona-cycle-v1-failure",
    "run-market-refresh-request-v1",
    "run-market-refresh-request-v1-failure",
    "run-role-talent-study-v1",
    "send-linkedin-reply-v1",
    "send-triage-reply-v1",
    "send-triage-reply-v1-failure",
    "setup-calcom-connection-v1",
    "stop-enrollment-v1",
    "sweep-context-requests-v1",
    "sweep-google-calendar-syncs-v1",
    "sweep-linkedin-replies-v1",
    "sweep-talent-intelligence-v1",
    "sync-google-calendar-v1",
    "sync-slack-threads-v1",
    "track-market-company-v1",
    "track-market-company-v1-failure",
    "update-autonomous-sourcing-learnings-v1",
    "update-autonomous-sourcing-learnings-v1-failure",
    "update-submission-card-v1",
    "write-autonomous-sourcing-personas-v1",
    "write-autonomous-sourcing-personas-v1-failure"
      ] and
      ([.data[] | [.id, (.triggers | length)]] | sort) == [
    ["accept-reply-v1", 1],
    ["accept-reply-v1-failure", 1],
    ["admit-linkedin-candidates-v1", 2],
    ["advance-autonomous-sourcing-personas-v1", 2],
    ["advance-autonomous-sourcing-v1", 1],
    ["backfill-market-headcount-v1", 2],
    ["backfill-market-headcount-v1-failure", 1],
    ["build-autonomous-sourcing-target-list-v1", 1],
    ["build-autonomous-sourcing-target-list-v1-failure", 1],
    ["build-context-brain-v1", 3],
    ["build-context-brain-v1-failure", 1],
    ["check-slack-channels-v1", 2],
    ["classify-reply-v1", 1],
    ["classify-reply-v1-failure", 1],
    ["compute-tenure-baselines-v1", 1],
    ["confirm-autonomous-sourcing-target-company-v1", 1],
    ["confirm-autonomous-sourcing-target-company-v1-failure", 1],
    ["connect-client-mailboxes-v1", 1],
    ["deliver-linkedin-actions-v1", 1],
    ["derive-person-career-facts-v1", 1],
    ["dispatch-a2-outbox-v1", 2],
    ["dispatch-a3-company-brain-outbox-v1", 2],
    ["dispatch-outbox-v1", 2],
    ["draft-campaign-copy-v1", 1],
    ["draft-campaign-copy-v1-failure", 1],
    ["draw-sourcing-label-samples-v1", 1],
    ["enqueue-due-company-brain-refreshes-v1", 1],
    ["enqueue-market-data-refresh-v1", 1],
    ["enqueue-market-news-research-v1", 1],
    ["enrich-campaign-member-v1", 1],
    ["enrich-campaign-member-v1-failure", 1],
    ["enrich-publication-v1", 1],
    ["enrol-autonomous-sourcing-roles-v1", 1],
    ["estimate-candidate-compensation-v1", 1],
    ["estimate-candidate-compensation-v1-failure", 1],
    ["evaluate-sourcing-run-v1", 1],
    ["evaluate-sourcing-run-v1-failure", 1],
    ["execute-provider-command-v1", 1],
    ["execute-provider-command-v1-failure", 1],
    ["execute-sourcing-run-v1", 1],
    ["execute-sourcing-run-v1-failure", 1],
    ["execute-sourcing-scan-v1", 1],
    ["execute-sourcing-scan-v1-failure", 1],
    ["extract-context-item-v1", 1],
    ["extract-context-item-v1-failure", 1],
    ["generate-company-brain-v1", 1],
    ["generate-company-brain-v1-failure", 1],
    ["generate-message-draft-v1", 1],
    ["generate-message-draft-v1-failure", 1],
    ["generate-role-brain-diff-v1", 1],
    ["generate-role-brain-diff-v1-failure", 1],
    ["generate-role-brain-v1", 1],
    ["generate-role-brain-v1-failure", 1],
    ["import-linkedin-profiles-v1", 1],
    ["import-linkedin-profiles-v1-failure", 1],
    ["infrastructure-canary", 0],
    ["invite-slack-channel-member-v1", 1],
    ["invite-slack-channel-member-v1-failure", 1],
    ["join-ready-sending-mailboxes-v1", 1],
    ["launch-campaign-v1", 1],
    ["launch-campaign-v1-failure", 1],
    ["notify-calcom-booking-v1", 2],
    ["notify-interested-reply-v1", 2],
    ["notify-interested-reply-v1-failure", 1],
    ["notify-landing-search-request-v1", 2],
    ["observe-linkedin-delivery-v1", 1],
    ["poll-linkedin-inbox-v1", 1],
    ["post-submission-card-v1", 2],
    ["prepare-linkedin-stage-v1", 2],
    ["process-calcom-inbox-v1", 2],
    ["process-linkedin-controls-v1", 1],
    ["process-slack-inbox-v1", 2],
    ["process-webhook-inbox-v1", 2],
    ["project-outcome-events-v1", 1],
    ["provision-role-sending-v1", 2],
    ["provision-slack-channel-v1", 1],
    ["provision-slack-channel-v1-failure", 1],
    ["raise-pending-client-chases-v1", 1],
    ["raise-unbooked-candidate-tasks-v1", 1],
    ["rank-role-target-companies-v1", 1],
    ["reconcile-calcom-bookings-v1", 1],
    ["reconcile-provider-v1", 2],
    ["reconcile-sending-v1", 2],
    ["recover-scoped-sending-stops-v1", 1],
    ["redact-agent-transcripts-v1", 1],
    ["redact-context-items-v1", 1],
    ["redact-filtered-profile-snapshots-v1", 1],
    ["redact-webhook-payloads-v1", 1],
    ["refresh-market-company-enrichment-v1", 1],
    ["refresh-market-company-v1", 1],
    ["refresh-market-company-v1-failure", 1],
    ["refresh-person-profile-v1", 2],
    ["refresh-talent-pool-v1", 1],
    ["release-sends-v1", 1],
    ["renew-google-calendar-channels-v1", 1],
    ["renew-sending-days-v1", 1],
    ["replay-autonomous-sourcing-fit-judgement-v1", 1],
    ["replay-autonomous-sourcing-fit-judgement-v1-failure", 1],
    ["replay-autonomous-sourcing-judgement-v1", 1],
    ["replay-autonomous-sourcing-judgement-v1-failure", 1],
    ["request-linkedin-enrollment-stage-v1", 2],
    ["rescore-sourcing-run-v1", 1],
    ["rescore-sourcing-run-v1-failure", 1],
    ["research-market-news-v1", 1],
    ["research-market-news-v1-failure", 1],
    ["respond-sourcing-chat-v1", 1],
    ["respond-sourcing-chat-v1-failure", 1],
    ["run-autonomous-sourcing-cycle-v1", 1],
    ["run-autonomous-sourcing-cycle-v1-failure", 1],
    ["run-autonomous-sourcing-persona-cycle-v1", 1],
    ["run-autonomous-sourcing-persona-cycle-v1-failure", 1],
    ["run-market-refresh-request-v1", 1],
    ["run-market-refresh-request-v1-failure", 1],
    ["run-role-talent-study-v1", 2],
    ["send-linkedin-reply-v1", 1],
    ["send-triage-reply-v1", 1],
    ["send-triage-reply-v1-failure", 1],
    ["setup-calcom-connection-v1", 2],
    ["stop-enrollment-v1", 2],
    ["sweep-context-requests-v1", 1],
    ["sweep-google-calendar-syncs-v1", 1],
    ["sweep-linkedin-replies-v1", 1],
    ["sweep-talent-intelligence-v1", 1],
    ["sync-google-calendar-v1", 1],
    ["sync-slack-threads-v1", 1],
    ["track-market-company-v1", 1],
    ["track-market-company-v1-failure", 1],
    ["update-autonomous-sourcing-learnings-v1", 1],
    ["update-autonomous-sourcing-learnings-v1-failure", 1],
    ["update-submission-card-v1", 1],
    ["write-autonomous-sourcing-personas-v1", 1],
    ["write-autonomous-sourcing-personas-v1-failure", 1]
      ] and
      (.page.hasMore // false) == false
    ' "${functions_file}" > /dev/null; then
    functions_verified=true
    break
  fi
  if [[ "${attempt}" != "12" ]]; then sleep 5; fi
done
test "${functions_verified}" = true

check=canary
test "${INNGEST_ENVIRONMENT}" = "staging"
invoke_file="${RUNNER_TEMP}/staging-inngest-canary-invoke.json"
invoke_status="$(curl --silent --show-error \
  --retry 3 \
  --retry-all-errors \
  --retry-delay 2 \
  --connect-timeout 10 \
  --max-time 30 \
  --request POST \
  --header "Authorization: Bearer ${INNGEST_API_KEY}" \
  --header "Content-Type: application/json" \
  --data "$(jq --null-input --compact-output \
    --arg key "batch-observation-${GITHUB_RUN_ID}-${GITHUB_RUN_ATTEMPT}-${OBSERVATION_SAMPLE}" \
    '{data:{},idempotencyKey:$key}')" \
  --output "${invoke_file}" \
  --write-out "%{http_code}" \
  "https://api.inngest.com/v2/apps/provena-workflows/functions/infrastructure-canary/invoke")"
case "${invoke_status}" in 200|201|202|409) ;; *) exit 1 ;; esac
run_id="$(jq --exit-status --raw-output '
  .data.runId | select(type == "string" and length > 0)
' "${invoke_file}")"


[[ "$run_id" =~ ^[A-Za-z0-9_-]{1,64}$ ]]
printf 'Release canary: run_id=%s\n' "$run_id"
run_file="$RUNNER_TEMP/staging-inngest-canary-run.json"
completed=false
# Inngest's run lookup can report a finished run as queued for over a minute.
for attempt in 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15 16 17 18 19 20 21 22 23 24 25 26 27 28 29 30; do
  run_http_status="$(curl --silent --show-error \
    --retry 3 \
    --retry-all-errors \
    --retry-delay 2 \
    --connect-timeout 10 \
    --max-time 30 \
    --header "Authorization: Bearer ${INNGEST_API_KEY}" \
    --output "${run_file}" \
    --write-out "%{http_code}" \
    "https://api.inngest.com/v2/runs/${run_id}?includeOutput=true")"
  if [[ "${run_http_status}" == "404" ]]; then
    if [[ "${attempt}" != "30" ]]; then sleep 10; fi
    continue
  fi
  test "${run_http_status}" = "200"
  jq --exit-status --arg run_id "${run_id}" '
    .data.id == $run_id and
    .data.app.id == "provena-workflows" and
    .data.function.id == "infrastructure-canary"
  ' "${run_file}" > /dev/null
  run_status="$(jq --exit-status --raw-output '.data.status' "${run_file}")"
  if [[ "${run_status}" == "COMPLETED" ]]; then
    if jq --exit-status '
      .data.output == {"status":"ok"}
    ' "${run_file}" > /dev/null; then
      completed=true
      break
    fi
    jq --exit-status '.data.output == null' "${run_file}" > /dev/null
  fi

case "$run_status" in
  FAILED|CANCELLED)
    printf 'Release canary failed: status=%s\n' "$run_status" >&2
    exit 1 ;;
  COMPLETED|RUNNING|QUEUED) ;;
  *) printf 'Release canary failed: reason=unexpected_status\n' >&2; exit 1 ;;
esac
  if [[ "${attempt}" != "30" ]]; then sleep 10; fi
done
if [[ "$completed" != true ]]; then
  printf 'Release canary failed: reason=completion_not_observed\n' >&2
  exit 1
fi
