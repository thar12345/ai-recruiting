import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";

import ts from "typescript";

import {
  WEB_SERVER_RUNTIME_ENVIRONMENT_NAMES,
  WORKFLOWS_RUNTIME_ENVIRONMENT_NAMES,
} from "../src/internal/runtime-env.js";
import {
  BACKUP_DATABASE_PROVISIONING_ENVIRONMENT_NAMES,
  HOSTED_PRODUCTION_RECOVERY_ENVIRONMENT_NAMES,
  PRODUCTION_BACKUP_ENVIRONMENT_NAMES,
  PRODUCTION_BACKUP_RESTORE_ENVIRONMENT_NAMES,
} from "../src/internal/backup-env.js";
import {
  DATASET_DATABASE_PROVISIONING_ENVIRONMENT_NAMES,
  PRODUCTION_TRAINING_DATASET_ENVIRONMENT_NAMES,
} from "../src/internal/dataset-env.js";
import { HOSTED_DATABASE_PROVISIONING_ENVIRONMENT_NAMES } from "../src/internal/release-env.js";
import { WEB_READINESS_ENVIRONMENT_NAMES } from "../src/internal/web-readiness-env.js";
import { WEB_PUBLIC_ENVIRONMENT_NAMES } from "../src/internal/web-public-env.js";
import { WORKFLOWS_READINESS_ENVIRONMENT_NAMES } from "../src/internal/workflows-readiness-env.js";

const SOURCE_EXTENSIONS = new Set([
  ".cjs",
  ".cts",
  ".js",
  ".jsx",
  ".mjs",
  ".mts",
  ".ts",
  ".tsx",
]);

const IGNORED_DIRECTORIES = new Set([
  // Agent worktrees live at `.claude/worktrees/<name>`, inside this checkout.
  // Each is a full copy of the repository on its own branch, so walking into
  // one makes this check read another branch's source as if it were ours: a
  // file in flight elsewhere fails the gate here, and a file deleted here
  // still passes because a sibling worktree still has it. Neither failure
  // names a worktree, so it reads as a phantom.
  ".claude",
  ".git",
  ".next",
  ".turbo",
  ".vercel",
  "blob-report",
  "coverage",
  "node_modules",
  "out",
  "playwright-report",
  "test-results",
]);

const INVENTORY_PATH = "packages/config/src/internal/environment-inventory.ts";
const LOCAL_SUPABASE_ENVIRONMENT_PATH = "scripts/database/supabase-cli.ts";
const PROVIDER_FREE_TEST_ENVIRONMENT_PATH =
  "packages/config/src/provider-free-test.ts";
const REVIEWED_WHOLE_ENVIRONMENT_DEFAULTS = new Map<
  string,
  Readonly<{ functionName: string; parameterIndex: number }>
>([
  [
    LOCAL_SUPABASE_ENVIRONMENT_PATH,
    { functionName: "localSupabaseEnvironment", parameterIndex: 1 },
  ],
  [
    PROVIDER_FREE_TEST_ENVIRONMENT_PATH,
    { functionName: "providerFreeTestEnvironment", parameterIndex: 0 },
  ],
]);

const CONFIG_BOOTSTRAP_PATHS = new Set([
  "packages/config/src/crust-probe.ts",
  "packages/config/src/exa-probe.ts",
  "packages/config/src/backup.ts",
  "packages/config/src/dataset.ts",
  "packages/config/src/staging-backup.ts",
  "packages/config/src/scoped-sending-health.ts",
  "packages/config/src/release.ts",
  "packages/config/src/web-public.ts",
  "packages/config/src/web-readiness.ts",
  "packages/config/src/web-server.ts",
  "packages/config/src/workflows.ts",
  "packages/config/src/workflows-readiness.ts",
  "scripts/members/bootstrap.ts",
  "scripts/outreach/admit-staging-ready-pool.ts",
  "scripts/operators/sending-release-authority.ts",
  "scripts/operators/production-sending-authority.ts",
]);

const ALLOWED_PROCESS_MEMBERS = new Map<string, ReadonlySet<string>>([
  [
    "scripts/local/verify-candidate-compensation-concurrency.ts",
    new Set(["argv", "exitCode"]),
  ],
  [
    "scripts/client-connect/simulate-assistant.ts",
    new Set(["argv", "exitCode", "off", "once"]),
  ],
  [
    "scripts/operators/instantly-staging-rollover.ts",
    new Set(["argv", "exitCode", "stdout", "stderr"]),
  ],
  [
    "scripts/local/verify-company-brain-regeneration-concurrency.ts",
    new Set(["argv", "exitCode"]),
  ],
  [
    "scripts/local/verify-autonomous-sourcing-search-concurrency.ts",
    new Set(["argv", "exitCode"]),
  ],
  [
    "scripts/local/verify-autonomous-sourcing-target-list-concurrency.ts",
    new Set(["argv", "exitCode"]),
  ],
  [
    "scripts/local/verify-autonomous-reject-redaction-concurrency.ts",
    new Set(["argv", "exitCode"]),
  ],
  [
    "scripts/local/verify-autonomous-sourcing-learnings-concurrency.ts",
    new Set(["argv", "exitCode"]),
  ],
  [
    "scripts/local/verify-autonomous-sourcing-advance-concurrency.ts",
    new Set(["argv", "exitCode"]),
  ],
  [
    "scripts/local/verify-autonomous-sourcing-judge-replay-concurrency.ts",
    new Set(["argv", "exitCode"]),
  ],
  [
    "scripts/local/verify-autonomous-sourcing-persona-search-plan-concurrency.ts",
    new Set(["argv", "exitCode"]),
  ],
  [
    "scripts/local/verify-autonomous-sourcing-role-persona-edit-concurrency.ts",
    new Set(["argv", "exitCode"]),
  ],
  [
    "scripts/local/verify-autonomous-sourcing-review-decision-concurrency.ts",
    new Set(["argv", "exitCode"]),
  ],
  [
    "scripts/operators/production-sending-credential.ts",
    new Set(["argv", "exitCode", "stdout", "stderr"]),
  ],
  [
    "scripts/operators/production-sending-authority.ts",
    new Set(["argv", "exitCode", "stdout", "stderr"]),
  ],
  [
    "scripts/infrastructure/observe-release-health.test.ts",
    new Set(["execPath"]),
  ],
  [
    "scripts/infrastructure/read-inngest-functions.test.ts",
    new Set(["execPath"]),
  ],
  [
    "scripts/infrastructure/schema-floor-advisory.ts",
    new Set(["argv", "stdout"]),
  ],
  [
    "scripts/infrastructure/schema-floor-advisory.test.ts",
    new Set(["execPath"]),
  ],
  [
    "scripts/infrastructure/verify-pr-readiness.ts",
    new Set(["argv", "exitCode", "stdout", "stderr"]),
  ],
  ["scripts/infrastructure/verify-pr-readiness.test.ts", new Set(["execPath"])],
  [
    "scripts/infrastructure/release-batches-cli.ts",
    new Set(["argv", "stdout", "stderr", "exitCode"]),
  ],
  [
    "apps/web/e2e/slack-phase1-journey-fixture.ts",
    new Set(["cwd", "execPath"]),
  ],
  [
    "scripts/operators/sending-mailbox-identity-alignment.ts",
    new Set(["argv", "stdout", "stderr", "exitCode"]),
  ],
  [
    "scripts/operators/sending-mailbox-identity-alignment.test.ts",
    new Set(["execPath"]),
  ],
  [
    "scripts/operators/scoped-sending-calendar.ts",
    new Set(["argv", "stdout", "stderr", "exitCode"]),
  ],
  ["scripts/operators/scoped-sending-calendar.test.ts", new Set(["execPath"])],
  [
    "scripts/operators/scoped-sending-adoption.ts",
    new Set(["argv", "stdout", "stderr", "exitCode"]),
  ],
  ["scripts/operators/scoped-sending-adoption.test.ts", new Set(["execPath"])],
  ["scripts/operators/scoped-sending-health.test.ts", new Set(["execPath"])],
  [
    "scripts/operators/scoped-sending-health.ts",
    new Set(["argv", "exitCode", "stdout", "stderr"]),
  ],
  [
    "scripts/domain/build-first-name-gender-data.ts",
    new Set(["argv", "exitCode"]),
  ],
  [
    "scripts/infrastructure/instantly-staging-maintenance.ts",
    new Set(["argv", "exitCode", "stdout", "stderr"]),
  ],
  [
    "scripts/backup/staging-maintenance-snapshot.ts",
    new Set(["argv", "exitCode", "stdout", "stderr"]),
  ],
  [
    "scripts/backup/staging-maintenance-custody.ts",
    new Set(["argv", "exitCode", "stdout", "stderr"]),
  ],
  [
    "scripts/backup/staging-maintenance-rehearse.ts",
    new Set(["argv", "exitCode", "stdout", "stderr"]),
  ],
  [
    "scripts/operators/scoped-sending-authority.ts",
    new Set(["argv", "exitCode", "stdout", "stderr"]),
  ],
  [
    "scripts/operators/ai-spend.ts",
    new Set(["argv", "exitCode", "stdout", "stderr"]),
  ],
  [
    "scripts/operators/company-brain-regeneration.ts",
    new Set(["argv", "exitCode", "stdout", "stderr"]),
  ],
  [
    "scripts/operators/market-headcount-backfill.ts",
    new Set(["argv", "exitCode", "stdout", "stderr"]),
  ],
  [
    "scripts/providers/crustdata-probe.ts",
    new Set(["argv", "exitCode", "stdin", "stdout"]),
  ],
  ["scripts/providers/crustdata-probe.test.ts", new Set(["execPath"])],
  // Launch only the current Node binary; this test supplies an empty child environment.
  [
    "packages/testkit/test/contact-enrichment-node.test.ts",
    new Set(["execPath"]),
  ],
  // Opt-in local-only Sourcing benchmark; no provider configuration reads.
  ["apps/web/e2e/agent-session.ts", new Set(["argv", "exitCode"])],
  ["apps/web/e2e/authenticated-test.ts", new Set(["cwd"])],
  ["apps/web/e2e/campaign-control-worker-fixture.ts", new Set(["cwd"])],
  ["apps/web/e2e/chat-worker-client.ts", new Set(["cwd"])],
  ["apps/web/e2e/chat-worker.ts", new Set(["exit", "on", "send"])],
  ["apps/web/e2e/company-brain-harness-client.ts", new Set(["cwd"])],
  ["apps/web/e2e/company-brain-harness.ts", new Set(["exit", "once", "send"])],
  ["apps/web/e2e/role-brain-harness-client.ts", new Set(["cwd"])],
  ["apps/web/e2e/role-brain-harness.ts", new Set(["exit", "once", "send"])],
  // Resolve checked-in marketing files next to the web project.
  [
    "apps/web/src/features/landing/landing-directory.server.ts",
    new Set(["cwd"]),
  ],
  [
    "apps/web/e2e/outreach-enrichment-worker-fixture.ts",
    new Set(["exit", "kill", "once", "pid", "send"]),
  ],
  [
    "apps/workflows/testkit/sending-campaign-browser-worker.ts",
    new Set(["argv", "exit", "on", "once", "send"]),
  ],
  [
    "apps/workflows/testkit/sourcing-run-browser-fixture.ts",
    new Set(["exit", "once", "send"]),
  ],
  [
    "apps/workflows/testkit/sourcing-activation-browser-worker.ts",
    new Set(["exit", "once", "send"]),
  ],
  [
    "apps/workflows/testkit/verify-enrichment-integration.ts",
    new Set(["once", "removeListener"]),
  ],
  [
    "apps/web/e2e/local-auth-runtime.ts",
    new Set(["connected", "disconnect", "exit", "once", "send"]),
  ],
  [
    "scripts/architecture/verify-boundaries.ts",
    new Set(["chdir", "cwd", "exitCode"]),
  ],
  [
    "scripts/database/create-migration.ts",
    new Set(["argv", "execPath", "exitCode"]),
  ],
  [
    "scripts/database/generate-day-window-fixture.ts",
    new Set(["argv", "exitCode"]),
  ],
  ["scripts/backup/provision-database-login.ts", new Set(["argv", "exitCode"])],
  [
    "scripts/dataset/provision-database-login.ts",
    new Set(["argv", "exitCode"]),
  ],
  ["scripts/dataset/check-training-export.ts", new Set(["argv", "exitCode"])],
  ["scripts/dataset/export-training-dataset.ts", new Set(["argv", "exitCode"])],
  ["scripts/dataset/verify-training-dataset.ts", new Set(["argv", "exitCode"])],
  ["scripts/backup/create-production-backup.ts", new Set(["argv", "exitCode"])],
  [
    "scripts/backup/download-production-backup.ts",
    new Set(["argv", "exitCode"]),
  ],
  [
    "scripts/backup/publish-production-backup.ts",
    new Set(["argv", "exitCode"]),
  ],
  [
    "scripts/backup/restore-production-backup-hosted.ts",
    new Set(["argv", "execPath", "exitCode"]),
  ],
  [
    "scripts/backup/verify-production-backup-recovery.ts",
    new Set(["argv", "exitCode"]),
  ],
  [
    "scripts/database/provision-hosted-database.ts",
    new Set(["argv", "execPath", "exitCode"]),
  ],
  [
    "scripts/database/rehearse-exa-foundation.ts",
    new Set(["argv", "exitCode"]),
  ],
  ["scripts/database/local-prisma-introspection.ts", new Set(["execPath"])],
  ["scripts/database/local-prisma-schema-check.ts", new Set(["execPath"])],
  ["scripts/database/local-supabase-lock.test.ts", new Set(["execPath"])],
  [
    "scripts/database/verify-prisma-generation.ts",
    new Set(["argv", "execPath", "exitCode"]),
  ],
  [
    "scripts/database/verify-migration-authority.ts",
    new Set(["argv", "exitCode"]),
  ],
  [
    "scripts/infrastructure/create-inngest-get-signature.ts",
    new Set(["argv", "exitCode"]),
  ],
  ["scripts/database/local-supabase-cli.ts", new Set(["argv", "exitCode"])],
  ["scripts/database/verify-drift.ts", new Set(["argv", "exitCode"])],
  [
    "scripts/database/verify-pg-catalog-names.ts",
    new Set(["argv", "exitCode"]),
  ],
  [
    "scripts/database/verify-migration-writers.ts",
    new Set(["argv", "exitCode"]),
  ],
  [
    "scripts/database/verify-outbox-event-producers.ts",
    new Set(["argv", "exitCode"]),
  ],
  ["scripts/database/verify-schema-revision.ts", new Set(["argv", "exitCode"])],
  ["scripts/local/health.ts", new Set(["argv", "exitCode"])],
  ["scripts/local/verify-ai-prompt-lifecycle.ts", new Set(["exitCode"])],
  ["scripts/local/ai-prompts.ts", new Set(["argv", "exitCode"])],
  ["scripts/local/market-news-check.ts", new Set(["argv", "exitCode"])],
  ["scripts/local/autonomous-sourcing-trial.ts", new Set(["argv", "exitCode"])],
  ["scripts/local/ai-status.ts", new Set(["argv", "exitCode"])],
  ["scripts/local/ai-account-canary-system.ts", new Set(["getuid"])],
  ["scripts/local/ai-account-canary.ts", new Set(["argv", "exitCode", "pid"])],
  ["scripts/local/agent-chat-eval-record.ts", new Set(["argv", "exitCode"])],
  ["scripts/local/fit-judge-eval-record.ts", new Set(["argv", "exitCode"])],
  ["scripts/local/move-read-eval-record.ts", new Set(["argv", "exitCode"])],
  [
    "scripts/local/autonomous-sourcing-persona-writer-eval.ts",
    new Set(["argv", "exitCode"]),
  ],
  ["scripts/local/sourcing-chat-eval-record.ts", new Set(["argv", "exitCode"])],
  ["scripts/local/sourcing-canary.ts", new Set(["argv", "exitCode"])],
  [
    "scripts/local/sourcing-chat-eval-compare.ts",
    new Set(["argv", "exitCode"]),
  ],
  ["scripts/local/sourcing-latency-report.ts", new Set(["argv", "exitCode"])],
  ["scripts/local/training-data-coverage.ts", new Set(["argv", "exitCode"])],
  [
    "scripts/local/sourcing-protected-attribute-report.ts",
    new Set(["argv", "exitCode"]),
  ],
  [
    "scripts/local/ai-config.ts",
    new Set(["argv", "exitCode", "getuid", "pid", "stdin", "stdout"]),
  ],
  ["scripts/local/setup.ts", new Set(["argv", "exitCode"])],
  ["scripts/local/triage-backfill.ts", new Set(["argv", "exitCode"])],
  [
    "scripts/local/inngest-dev.ts",
    new Set(["argv", "exitCode", "off", "on", "pid", "platform"]),
  ],
  ["scripts/local/verify-auth-member-access.ts", new Set(["argv", "exitCode"])],
  [
    "scripts/local/verify-candidate-review-concurrency.ts",
    new Set(["argv", "stdout"]),
  ],
  [
    "scripts/local/verify-linkedin-admission-concurrency.ts",
    new Set(["argv", "exitCode"]),
  ],
  [
    "scripts/local/verify-linkedin-inbox-concurrency.ts",
    new Set(["argv", "exitCode"]),
  ],
  [
    "scripts/local/verify-linkedin-control-concurrency.ts",
    new Set(["argv", "exitCode"]),
  ],
  [
    "scripts/local/verify-linkedin-remote-control-concurrency.ts",
    new Set(["argv", "exitCode"]),
  ],
  [
    "scripts/local/verify-linkedin-sender-incident-concurrency.ts",
    new Set(["argv", "exitCode"]),
  ],
  [
    "scripts/local/verify-linkedin-reply-capture-concurrency.ts",
    new Set(["argv", "exitCode"]),
  ],
  [
    "scripts/local/verify-linkedin-triage-reply-concurrency.ts",
    new Set(["argv", "exitCode"]),
  ],
  [
    "scripts/local/verify-linkedin-delivery-concurrency.ts",
    new Set(["argv", "exitCode"]),
  ],
  [
    "scripts/local/verify-linkedin-delivery-ledger-concurrency.ts",
    new Set(["argv", "exitCode"]),
  ],
  [
    "scripts/local/verify-linkedin-stage-preparation.ts",
    new Set(["argv", "exitCode"]),
  ],
  [
    "scripts/local/verify-campaign-sequence-concurrency.ts",
    new Set(["argv", "exitCode"]),
  ],
  [
    "scripts/local/verify-local-outreach-acceptance-concurrency.ts",
    new Set(["argv", "exitCode", "stderr", "stdout"]),
  ],
  [
    "scripts/local/verify-sending-launch-recovery.ts",
    new Set(["argv", "exitCode"]),
  ],
  [
    "scripts/local/verify-sending-release-authority-concurrency.ts",
    new Set(["argv", "exitCode"]),
  ],
  [
    "scripts/local/verify-sending-release-effect-admission-concurrency.ts",
    new Set(["argv", "exitCode"]),
  ],
  [
    "scripts/local/verify-staging-ready-pool-admission-concurrency.ts",
    new Set(["argv", "exitCode"]),
  ],
  [
    "scripts/local/verify-enrollment-control-concurrency.ts",
    new Set(["argv", "exitCode"]),
  ],
  [
    "scripts/local/verify-reply-handoff-concurrency.ts",
    new Set(["argv", "exitCode", "stderr", "stdout"]),
  ],
  [
    "scripts/local/slack-decision-concurrency.ts",
    new Set(["argv", "exitCode", "stderr", "stdout"]),
  ],
  [
    "scripts/local/verify-triage-decision-concurrency.ts",
    new Set(["argv", "exitCode", "stderr", "stdout"]),
  ],
  [
    "scripts/local/verify-triage-reply-send-concurrency.ts",
    new Set(["argv", "exitCode", "stderr", "stdout"]),
  ],
  [
    "scripts/local/verify-triage-acceptance.ts",
    new Set(["argv", "cwd", "execPath"]),
  ],
  [
    "scripts/local/verify-company-creation-concurrency.ts",
    new Set(["argv", "exitCode"]),
  ],
  [
    "scripts/local/verify-role-hiring-manager-concurrency.ts",
    new Set(["argv", "exitCode"]),
  ],
  [
    "scripts/local/verify-talent-intelligence-spend-concurrency.ts",
    new Set(["argv", "exitCode"]),
  ],
  [
    "scripts/local/verify-talent-intelligence-outcome-events-concurrency.ts",
    new Set(["argv", "exitCode"]),
  ],
  [
    "scripts/local/verify-talent-pool-concurrency.ts",
    new Set(["argv", "exitCode"]),
  ],
  [
    "scripts/local/verify-mcp-oauth-concurrency.ts",
    new Set(["argv", "exitCode"]),
  ],
  [
    "scripts/local/verify-client-connect-consent-concurrency.ts",
    new Set(["argv", "exitCode"]),
  ],
  [
    "scripts/local/verify-mcp-call-admission-concurrency.ts",
    new Set(["argv", "exitCode"]),
  ],
  [
    "scripts/local/verify-client-connection-control-concurrency.ts",
    new Set(["argv", "exitCode"]),
  ],
  [
    "scripts/local/verify-context-item-intake-concurrency.ts",
    new Set(["argv", "exitCode"]),
  ],
  [
    "scripts/local/verify-context-request-concurrency.ts",
    new Set(["argv", "exitCode"]),
  ],
  [
    "scripts/local/verify-context-brain-build-concurrency.ts",
    new Set(["argv", "exitCode"]),
  ],
  [
    "scripts/local/verify-context-retention-concurrency.ts",
    new Set(["argv", "exitCode"]),
  ],
  [
    "scripts/local/verify-agent-turn-concurrency.ts",
    new Set(["argv", "exitCode"]),
  ],
  [
    "scripts/local/verify-agent-proposal-concurrency.ts",
    new Set(["argv", "exitCode"]),
  ],
  [
    "scripts/local/verify-agent-job-watch-concurrency.ts",
    new Set(["argv", "exitCode"]),
  ],
  [
    "scripts/local/verify-agent-turn-runtime.ts",
    new Set(["argv", "exitCode", "stderr", "stdout"]),
  ],
  [
    "scripts/local/verify-company-domain-concurrency.ts",
    new Set(["argv", "exitCode"]),
  ],
  [
    "scripts/local/verify-candidate-stage-concurrency.ts",
    new Set(["argv", "exitCode"]),
  ],
  [
    "scripts/local/verify-sending-observation-concurrency.ts",
    new Set(["argv", "exitCode"]),
  ],
  [
    "scripts/local/verify-worker-database-access.ts",
    new Set(["argv", "exitCode"]),
  ],
  [
    "scripts/local/verify-workflow-runtime.ts",
    new Set(["argv", "cwd", "execPath", "exitCode", "kill", "platform"]),
  ],
  ["scripts/test/provider-free-environment.test.ts", new Set(["execPath"])],
  [
    "scripts/test/require-provider-free-ports.ts",
    new Set(["argv", "exitCode"]),
  ],
  [
    "scripts/test/run-provider-free.ts",
    new Set(["argv", "exitCode", "platform"]),
  ],
  ["scripts/members/bootstrap.ts", new Set(["argv", "exitCode"])],
  ["scripts/members/chat-pilot.ts", new Set(["argv", "exitCode"])],
  ["scripts/members/chat-rollout.ts", new Set(["argv", "exitCode"])],
  [
    "scripts/operators/autonomous-judge-replay.ts",
    new Set(["argv", "exitCode"]),
  ],
  [
    "scripts/operators/autonomous-sourcing-policy.ts",
    new Set(["argv", "exitCode"]),
  ],
  ["scripts/database/sourcing-row-counts.ts", new Set(["argv", "exitCode"])],
  [
    "scripts/outreach/admit-staging-ready-pool.ts",
    new Set(["argv", "exitCode"]),
  ],
  [
    "scripts/operators/sending-release-authority.ts",
    new Set(["argv", "exitCode"]),
  ],
  [
    "scripts/operators/linkedin-delivery-authority.ts",
    new Set(["argv", "exitCode"]),
  ],
  [
    "scripts/members/local-members.ts",
    new Set(["argv", "exitCode", "getuid", "pid", "stdin", "stdout"]),
  ],
  ["scripts/seed/seed.ts", new Set(["argv", "exitCode"])],
  [
    "packages/config/scripts/verify-environment-access.ts",
    new Set(["cwd", "exitCode"]),
  ],
]);

const ALLOWED_GLOBAL_MEMBERS = new Map<string, ReadonlySet<string>>([
  // The shared web pool survives hot reloads on one named global slot.
  [
    "packages/database/src/shared-database-runtime.ts",
    new Set(["__provenaSharedDatabaseRuntimes"]),
  ],
  [
    "apps/web/src/features/tasks/components/tasks-refresher.tsx",
    new Set(["setInterval", "clearInterval"]),
  ],
  [
    "scripts/operators/sending-mailbox-identity-alignment-cases.ts",
    new Set(["fetch"]),
  ],
  ["scripts/operators/scoped-sending-calendar-cases.ts", new Set(["fetch"])],
  ["scripts/operators/scoped-sending-adoption-cases.ts", new Set(["fetch"])],
  ["scripts/operators/scoped-sending-health-cases.ts", new Set(["fetch"])],
  // The Members refresh owner checks visible overlays and owns its browser
  // timers: a poll, and a re-check when settled evidence lapses that retries
  // while the page is blocked.
  [
    "apps/web/src/features/outreach/components/members-refresher.tsx",
    new Set([
      "getComputedStyle",
      "setInterval",
      "clearInterval",
      "setTimeout",
      "clearTimeout",
    ]),
  ],
  [
    "apps/web/src/features/roles/sourcing-run/sourcing-run-panel.tsx",
    new Set(["setInterval", "clearInterval"]),
  ],
  // The Triage refresh owner checks visible overlays and owns one browser timer.
  [
    "apps/web/src/features/triage/components/triage-refresher.tsx",
    new Set(["getComputedStyle", "setInterval", "clearInterval"]),
  ],
  // Slack cards read worker results without interrupting an open dialog or form.
  [
    "apps/web/src/features/companies/components/slack-state-refresher.tsx",
    new Set(["getComputedStyle", "setInterval", "clearInterval"]),
  ],
  // TS1 selects a thread only where the list and thread sit side by side.
  [
    "apps/web/src/features/triage/components/inbox-list.tsx",
    new Set(["matchMedia"]),
  ],
  // The reply search settles on one debounce timer before it navigates.
  [
    "apps/web/src/features/triage/components/list-controls.tsx",
    new Set(["setTimeout", "clearTimeout"]),
  ],
  // Isolated synthetic child denies network while importing the actual manual CLI.
  ["scripts/providers/crustdata-probe-cases.ts", new Set(["fetch"])],
  ["apps/web/e2e/app.spec.ts", new Set(["getComputedStyle", "localStorage"])],
  // Test-only component executor: no app route or provider capability is mounted.
  ["apps/web/e2e/publish-candidates.spec.ts", new Set(["publishHarness"])],
  [
    "apps/web/e2e/publish-harness/main.tsx",
    new Set(["location", "publishHarness"]),
  ],
  // One conformance case carries a script that would open a dialog and stall
  // the run; the spec neutralises it rather than editing the case.
  ["apps/web/e2e/campaign-copy-conformance.spec.ts", new Set(["alert"])],
  [
    "apps/web/e2e/design-system.dev.spec.ts",
    new Set(["getComputedStyle", "localStorage"]),
  ],
  [
    "apps/web/src/components/ui/sidebar.tsx",
    new Set(["addEventListener", "removeEventListener"]),
  ],
  // The contenteditable toolbar acts on the live selection.
  [
    "apps/web/src/features/outreach/components/sequence-editor.tsx",
    new Set(["getSelection"]),
  ],
  // SC11's dirty-editor guard owns the native unload listener and compares
  // link destinations with the current URL before intercepting navigation.
  [
    "apps/web/src/features/outreach/components/unsaved-sequence-navigation.tsx",
    new Set(["addEventListener", "location", "removeEventListener"]),
  ],
  // The browser trace scrubbers keep a path only for the page's own origin.
  ["apps/web/src/instrumentation-client.ts", new Set(["location"])],
  // Synthetic unload events verify dirty, clean and confirmed-navigation paths.
  [
    "apps/web/src/features/outreach/components/sequence-editor.test.tsx",
    new Set(["dispatchEvent"]),
  ],
  [
    "apps/web/src/features/outreach/components/unsaved-sequence-navigation.test.tsx",
    new Set(["dispatchEvent"]),
  ],
  ["apps/web/src/hooks/use-mobile.ts", new Set(["matchMedia"])],
  ["packages/domain/src/autonomous-sourcing/brief.ts", new Set(["crypto"])],
  [
    "packages/domain/src/autonomous-sourcing/persona-search-plan.ts",
    new Set(["crypto"]),
  ],
  ["packages/domain/src/context-brain.ts", new Set(["crypto"])],
  ["packages/domain/src/publication-validation.ts", new Set(["crypto"])],
  ["packages/domain/src/role-brain-transcript.ts", new Set(["crypto"])],
  [
    "packages/domain/src/talent-intelligence/role-brief.ts",
    new Set(["crypto"]),
  ],
  [
    "packages/domain/src/talent-intelligence/target-ranking.ts",
    new Set(["crypto"]),
  ],
  ["packages/domain/src/sending/webhook-identity.ts", new Set(["crypto"])],
  ["packages/config/src/internal/web-public-env.ts", new Set(["atob"])],
]);

function expectedNames(
  ...names: readonly (readonly string[])[]
): ReadonlySet<string> {
  return new Set(names.flat());
}

const expectedDirectReads = new Map<string, ReadonlySet<string>>([
  [
    "packages/config/src/provider-free-test.ts",
    new Set(["CI", "GITHUB_ACTIONS"]),
  ],
  [
    "packages/config/src/scoped-sending-health.ts",
    new Set([
      "INSTANTLY_API_KEY",
      "SUPABASE_PROJECT_REF",
      "SUPABASE_REGION",
      "DIRECT_URL",
      "GITHUB_ACTIONS",
      "GITHUB_EVENT_NAME",
      "GITHUB_REF",
      "GITHUB_REPOSITORY",
      "PROVENA_GITHUB_ENVIRONMENT",
      "INSTANTLY_PROVIDER_EXECUTION_ENABLED",
      "SENDING_RELEASE_ENABLED",
      "SND06_INACTIVE_CAMPAIGN_ENABLED",
      "TRIAGE_REPLY_SEND_ENABLED",
    ]),
  ],
  ["packages/config/src/crust-probe.ts", new Set(["CRUSTDATA_API_KEY"])],
  ["packages/config/src/exa-probe.ts", new Set(["EXA_API_KEY"])],
  ["apps/web/playwright.shared.ts", new Set(["CI"])],
  [
    "apps/web/src/instrumentation-client.ts",
    new Set(["NEXT_PUBLIC_APP_ENV", "NEXT_PUBLIC_SENTRY_DSN"]),
  ],
  ["apps/web/next.config.ts", new Set(["APP_VERSION"])],
  ["apps/workflows/next.config.ts", new Set(["APP_VERSION"])],
  [
    "apps/web/src/instrumentation.ts",
    new Set([
      "APP_ENV",
      "APP_VERSION",
      "NEXT_RUNTIME",
      "OTEL_EXPORTER_OTLP_HEADERS",
      "OTEL_EXPORTER_OTLP_TRACES_ENDPOINT",
    ]),
  ],
  [
    "apps/web/src/observability.ts",
    new Set(["APP_ENV", "APP_VERSION", "LOG_LEVEL"]),
  ],
  [
    "apps/web/src/sentry.server.config.ts",
    new Set(["APP_ENV", "APP_VERSION", "SENTRY_DSN"]),
  ],
  [
    "apps/web/src/design-system/environment-accent.ts",
    new Set(["NEXT_PUBLIC_APP_ENV"]),
  ],
  ["apps/web/src/app/dev/design-system/page.tsx", new Set(["NODE_ENV"])],
  ["apps/web/src/app/dev/design-system/chat/page.tsx", new Set(["NODE_ENV"])],
  ["apps/web/src/proxy.ts", new Set(["NODE_ENV"])],
  [
    "scripts/members/bootstrap.ts",
    new Set([
      "DIRECT_URL",
      "GITHUB_ACTIONS",
      "GITHUB_EVENT_NAME",
      "GITHUB_REF",
      "GITHUB_REPOSITORY",
      "PRODUCTION_SUPABASE_PROJECT_REF",
      "PROVENA_GITHUB_ENVIRONMENT",
      "STAGING_SUPABASE_PROJECT_REF",
      "SUPABASE_PROJECT_REF",
      "SUPABASE_REGION",
    ]),
  ],
  [
    "scripts/outreach/admit-staging-ready-pool.ts",
    new Set([
      "DIRECT_URL",
      "PRODUCTION_SUPABASE_PROJECT_REF",
      "STAGING_SUPABASE_PROJECT_REF",
      "SUPABASE_PROJECT_REF",
      "SUPABASE_REGION",
    ]),
  ],
  [
    "scripts/operators/production-sending-authority.ts",
    new Set([
      "PROVENA_SENDING_AUTHORITY_OPERATION",
      "PROVENA_SENDING_AUTHORITY_REQUEST",
      "PROVENA_SENDING_EVIDENCE_REVIEWED",
      "INSTANTLY_API_KEY",
    ]),
  ],
  [
    "scripts/operators/sending-release-authority.ts",
    new Set([
      "DIRECT_URL",
      "GITHUB_ACTIONS",
      "GITHUB_EVENT_NAME",
      "GITHUB_REF",
      "GITHUB_REPOSITORY",
      "GITHUB_SHA",
      "PRODUCTION_SUPABASE_PROJECT_REF",
      "PROVENA_GITHUB_ENVIRONMENT",
      "STAGING_SUPABASE_PROJECT_REF",
      "SUPABASE_PROJECT_REF",
      "SUPABASE_REGION",
    ]),
  ],
  [
    "apps/workflows/src/instrumentation.ts",
    new Set([
      "APP_ENV",
      "APP_VERSION",
      "NEXT_RUNTIME",
      "OTEL_EXPORTER_OTLP_HEADERS",
      "OTEL_EXPORTER_OTLP_TRACES_ENDPOINT",
    ]),
  ],
  [
    "apps/workflows/src/observability.ts",
    new Set(["APP_ENV", "APP_VERSION", "LOG_LEVEL"]),
  ],
  [
    "apps/workflows/src/sentry.server.config.ts",
    new Set(["APP_ENV", "APP_VERSION", "SENTRY_DSN"]),
  ],
  [
    "packages/config/src/staging-backup.ts",
    new Set([
      "APP_ENV",
      "APP_VERSION",
      "GITHUB_REF",
      "DIRECT_URL",
      "SUPABASE_PROJECT_REF",
      "SUPABASE_ORG_ID",
      "SUPABASE_REGION",
      "SUPABASE_ACCESS_TOKEN",
      "INNGEST_API_KEY",
      "INNGEST_ENVIRONMENT",
      "VERCEL_TOKEN",
      "VERCEL_ORG_ID",
      "VERCEL_WEB_PROJECT_ID",
      "VERCEL_WORKFLOWS_PROJECT_ID",
      "VERCEL_WEB_BOOTSTRAP_DEPLOYMENT_ID",
      "VERCEL_WORKFLOWS_BOOTSTRAP_DEPLOYMENT_ID",
      "HEALTHCHECK_TOKEN",
      "SENDING_RELEASE_ENABLED",
      "INSTANTLY_PROVIDER_EXECUTION_ENABLED",
      "SND06_INACTIVE_CAMPAIGN_ENABLED",
      "TRIAGE_REPLY_SEND_ENABLED",
      "SLACK_CLIENT_APPROVAL_ENABLED",
    ]),
  ],
  [
    "packages/config/src/backup.ts",
    expectedNames(
      BACKUP_DATABASE_PROVISIONING_ENVIRONMENT_NAMES,
      HOSTED_PRODUCTION_RECOVERY_ENVIRONMENT_NAMES,
      PRODUCTION_BACKUP_ENVIRONMENT_NAMES,
      PRODUCTION_BACKUP_RESTORE_ENVIRONMENT_NAMES,
    ),
  ],
  [
    "packages/config/src/dataset.ts",
    expectedNames(
      DATASET_DATABASE_PROVISIONING_ENVIRONMENT_NAMES,
      PRODUCTION_TRAINING_DATASET_ENVIRONMENT_NAMES,
    ),
  ],
  [
    "packages/config/src/release.ts",
    expectedNames(HOSTED_DATABASE_PROVISIONING_ENVIRONMENT_NAMES),
  ],
  [
    "packages/config/src/web-public.ts",
    expectedNames(WEB_PUBLIC_ENVIRONMENT_NAMES),
  ],
  [
    "packages/config/src/web-readiness.ts",
    expectedNames(WEB_READINESS_ENVIRONMENT_NAMES),
  ],
  [
    "packages/config/src/web-server.ts",
    expectedNames(
      WEB_SERVER_RUNTIME_ENVIRONMENT_NAMES,
      WEB_PUBLIC_ENVIRONMENT_NAMES,
    ),
  ],
  [
    "packages/config/src/workflows.ts",
    expectedNames(WORKFLOWS_RUNTIME_ENVIRONMENT_NAMES),
  ],
  [
    "packages/config/src/workflows-readiness.ts",
    expectedNames(WORKFLOWS_READINESS_ENVIRONMENT_NAMES),
  ],
]);

interface Violation {
  readonly file: string;
  readonly line: number;
  readonly message: string;
}

interface Inspection {
  readonly directReads: readonly string[];
  readonly inventoryReads: number;
  readonly reviewedWholeEnvironmentReads: number;
  readonly violations: readonly Violation[];
}

interface RuleFixture {
  readonly path?: string;
  readonly source: string;
}

type AccessExpression =
  ts.ElementAccessExpression | ts.PropertyAccessExpression;
type IsAmbientIdentifier = (
  identifier: ts.Identifier,
  expectedName: string,
) => boolean;

function unwrapExpression(expression: ts.Expression): ts.Expression {
  let current = expression;
  while (
    ts.isParenthesizedExpression(current) ||
    ts.isAsExpression(current) ||
    ts.isTypeAssertionExpression(current) ||
    ts.isNonNullExpression(current) ||
    ts.isSatisfiesExpression(current) ||
    ts.isPartiallyEmittedExpression(current)
  ) {
    current = current.expression;
  }
  return current;
}

function accessedName(expression: AccessExpression): string | undefined {
  if (ts.isPropertyAccessExpression(expression)) return expression.name.text;

  const argument = expression.argumentExpression;
  if (
    argument !== undefined &&
    (ts.isStringLiteral(argument) ||
      ts.isNoSubstitutionTemplateLiteral(argument))
  ) {
    return argument.text;
  }
  return undefined;
}

function isAccessExpression(node: ts.Node): node is AccessExpression {
  return (
    ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)
  );
}

function accessTarget(expression: AccessExpression): ts.Expression {
  return unwrapExpression(expression.expression);
}

function isGlobalObject(
  expression: ts.Expression,
  isAmbientIdentifier: IsAmbientIdentifier,
): boolean {
  const unwrapped = unwrapExpression(expression);
  if (
    ts.isIdentifier(unwrapped) &&
    ["global", "globalThis", "self", "window"].some((name) =>
      isAmbientIdentifier(unwrapped, name),
    )
  ) {
    return true;
  }

  const name = isAccessExpression(unwrapped)
    ? accessedName(unwrapped)
    : undefined;
  return (
    isAccessExpression(unwrapped) &&
    name !== undefined &&
    ["global", "globalThis", "self", "window"].includes(name) &&
    isGlobalObject(accessTarget(unwrapped), isAmbientIdentifier)
  );
}

function staticStringValue(expression: ts.Expression): string | undefined {
  const unwrapped = unwrapExpression(expression);
  if (
    ts.isStringLiteral(unwrapped) ||
    ts.isNoSubstitutionTemplateLiteral(unwrapped)
  ) {
    return unwrapped.text;
  }
  if (
    ts.isBinaryExpression(unwrapped) &&
    unwrapped.operatorToken.kind === ts.SyntaxKind.PlusToken
  ) {
    const left = staticStringValue(unwrapped.left);
    const right = staticStringValue(unwrapped.right);
    return left === undefined || right === undefined ? undefined : left + right;
  }
  if (ts.isTemplateExpression(unwrapped)) {
    let value = unwrapped.head.text;
    for (const span of unwrapped.templateSpans) {
      const expressionValue = staticStringValue(span.expression);
      if (expressionValue === undefined) return undefined;
      value += expressionValue + span.literal.text;
    }
    return value;
  }
  return undefined;
}

function isRequireProcessCall(
  expression: ts.Expression,
  isAmbientIdentifier: IsAmbientIdentifier,
): boolean {
  const unwrapped = unwrapExpression(expression);
  if (!ts.isCallExpression(unwrapped)) return false;
  const callee = unwrapExpression(unwrapped.expression);
  if (!ts.isIdentifier(callee) || !isAmbientIdentifier(callee, "require")) {
    return false;
  }
  const moduleName = unwrapped.arguments[0];
  return moduleName !== undefined && isProcessModule(moduleName);
}

function isGlobalProcess(
  expression: ts.Expression,
  isAmbientIdentifier: IsAmbientIdentifier,
): boolean {
  const unwrapped = unwrapExpression(expression);
  if (ts.isIdentifier(unwrapped) && isAmbientIdentifier(unwrapped, "process")) {
    return true;
  }
  if (isRequireProcessCall(unwrapped, isAmbientIdentifier)) return true;

  return (
    isAccessExpression(unwrapped) &&
    accessedName(unwrapped) === "process" &&
    isGlobalObject(accessTarget(unwrapped), isAmbientIdentifier)
  );
}

function isProcessEnvironment(
  expression: ts.Expression,
  isAmbientIdentifier: IsAmbientIdentifier,
): boolean {
  const unwrapped = unwrapExpression(expression);
  return (
    isAccessExpression(unwrapped) &&
    accessedName(unwrapped) === "env" &&
    isGlobalProcess(accessTarget(unwrapped), isAmbientIdentifier)
  );
}

function isExactDirectEnvironmentRead(
  expression: AccessExpression,
  isAmbientIdentifier: IsAmbientIdentifier,
): boolean {
  if (
    !ts.isPropertyAccessExpression(expression) ||
    expression.questionDotToken !== undefined
  ) {
    return false;
  }

  const environment = expression.expression;
  return (
    ts.isPropertyAccessExpression(environment) &&
    environment.questionDotToken === undefined &&
    ts.isIdentifier(environment.expression) &&
    isAmbientIdentifier(environment.expression, "process") &&
    environment.name.text === "env"
  );
}

function lineOf(sourceFile: ts.SourceFile, node: ts.Node): number {
  return sourceFile.getLineAndCharacterOfPosition(node.getStart()).line + 1;
}

function violation(
  file: string,
  sourceFile: ts.SourceFile,
  node: ts.Node,
  message: string,
): Violation {
  return {
    file,
    line: lineOf(sourceFile, node),
    message,
  };
}

function isObjectKeysInventoryUse(
  node: ts.Expression,
  isAmbientIdentifier: IsAmbientIdentifier,
): boolean {
  if (
    !ts.isPropertyAccessExpression(node) ||
    node.questionDotToken !== undefined ||
    !ts.isIdentifier(node.expression) ||
    !isAmbientIdentifier(node.expression, "process") ||
    node.name.text !== "env"
  ) {
    return false;
  }

  const parent = node.parent;
  if (
    !ts.isCallExpression(parent) ||
    parent.arguments.length !== 1 ||
    parent.arguments[0] !== node
  ) {
    return false;
  }
  const callee = unwrapExpression(parent.expression);
  if (!(
    ts.isPropertyAccessExpression(callee) &&
    callee.questionDotToken === undefined &&
    ts.isIdentifier(callee.expression) &&
    isAmbientIdentifier(callee.expression, "Object") &&
    callee.name.text === "keys"
  )) {
    return false;
  }

  let ancestor: ts.Node | undefined = parent.parent;
  while (ancestor !== undefined) {
    if (ts.isFunctionLike(ancestor)) {
      return (
        ts.isFunctionDeclaration(ancestor) &&
        ancestor.name?.text === "configuredEnvironmentNames"
      );
    }
    ancestor = ancestor.parent;
  }

  return false;
}

function isReviewedWholeEnvironmentDefault(
  relativePath: string,
  node: ts.Expression,
  isAmbientIdentifier: IsAmbientIdentifier,
): boolean {
  const rule = REVIEWED_WHOLE_ENVIRONMENT_DEFAULTS.get(relativePath);
  if (rule === undefined) return false;
  if (
    !ts.isPropertyAccessExpression(node) ||
    node.questionDotToken !== undefined ||
    !ts.isIdentifier(node.expression) ||
    !isAmbientIdentifier(node.expression, "process") ||
    node.name.text !== "env"
  ) {
    return false;
  }

  const parameter = node.parent;
  if (
    !ts.isParameter(parameter) ||
    parameter.initializer !== node ||
    !ts.isIdentifier(parameter.name) ||
    parameter.name.text !== "inheritedEnvironment"
  ) {
    return false;
  }
  const declaration = parameter.parent;
  return (
    ts.isFunctionDeclaration(declaration) &&
    declaration.parent === declaration.getSourceFile() &&
    declaration.name?.text === rule.functionName &&
    declaration.modifiers?.some(
      (modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword,
    ) === true &&
    declaration.parameters.length > rule.parameterIndex &&
    declaration.parameters[rule.parameterIndex] === parameter &&
    declaration.getSourceFile() === node.getSourceFile()
  );
}

function isProcessModule(moduleName: ts.Expression): boolean {
  const value = staticStringValue(moduleName);
  return value === "node:process" || value === "process";
}

function isNodeModule(moduleName: ts.Expression): boolean {
  const value = staticStringValue(moduleName);
  return value === "node:module" || value === "module";
}

function isNodeVmModule(moduleName: ts.Expression): boolean {
  const value = staticStringValue(moduleName);
  return value === "node:vm" || value === "vm";
}

function hasRuntimeImport(node: ts.ImportDeclaration): boolean {
  const clause = node.importClause;
  if (clause === undefined) return true;
  if (clause.isTypeOnly) return false;
  if (clause.name !== undefined) return true;
  if (clause.namedBindings === undefined) return false;
  return (
    ts.isNamespaceImport(clause.namedBindings) ||
    clause.namedBindings.elements.some((element) => !element.isTypeOnly)
  );
}

function hasRuntimeExport(node: ts.ExportDeclaration): boolean {
  if (node.isTypeOnly) return false;
  if (node.exportClause === undefined) return true;
  if (ts.isNamespaceExport(node.exportClause)) return true;
  return node.exportClause.elements.some((element) => !element.isTypeOnly);
}

function importsCreateRequire(node: ts.ImportDeclaration): boolean {
  if (!isNodeModule(node.moduleSpecifier)) return false;
  const clause = node.importClause;
  if (clause === undefined || clause.isTypeOnly) return false;
  if (clause.name !== undefined) return true;

  const bindings = clause.namedBindings;
  if (bindings === undefined) return false;
  if (ts.isNamespaceImport(bindings)) return true;

  return bindings.elements.some(
    (element) =>
      !element.isTypeOnly &&
      ["createRequire", "default", "Module"].includes(
        element.propertyName?.text ?? element.name.text,
      ),
  );
}

function exportsCreateRequire(node: ts.ExportDeclaration): boolean {
  if (
    node.moduleSpecifier === undefined ||
    !isNodeModule(node.moduleSpecifier) ||
    node.isTypeOnly
  ) {
    return false;
  }
  const clause = node.exportClause;
  if (clause === undefined || ts.isNamespaceExport(clause)) return true;
  return clause.elements.some(
    (element) =>
      !element.isTypeOnly &&
      ["createRequire", "default", "Module"].includes(
        element.propertyName?.text ?? element.name.text,
      ),
  );
}

function propertyName(node: ts.PropertyName): string | undefined {
  if (
    ts.isIdentifier(node) ||
    ts.isStringLiteral(node) ||
    ts.isNumericLiteral(node) ||
    ts.isNoSubstitutionTemplateLiteral(node)
  ) {
    return node.text;
  }
  return undefined;
}

function isConfigBootstrapRead(
  node: AccessExpression,
  environmentName: string,
): boolean {
  const property = node.parent;
  if (
    !ts.isPropertyAssignment(property) ||
    property.initializer !== node ||
    propertyName(property.name) !== environmentName
  ) {
    return false;
  }

  const object = property.parent;
  if (!ts.isObjectLiteralExpression(object)) return false;

  const parent = object.parent;
  if (ts.isReturnStatement(parent) && parent.expression === object) {
    const block = parent.parent;
    const declaration = block.parent;
    return (
      ts.isBlock(block) &&
      ts.isFunctionDeclaration(declaration) &&
      declaration.body === block &&
      declaration.name?.text === "readEnvironment" &&
      ts.isSourceFile(declaration.parent)
    );
  }

  const declaration = parent;
  if (
    !ts.isVariableDeclaration(declaration) ||
    declaration.initializer !== object ||
    !ts.isIdentifier(declaration.name) ||
    declaration.name.text !== "environment"
  ) {
    return false;
  }
  const declarationList = declaration.parent;
  const statement = declarationList.parent;
  return (
    ts.isVariableDeclarationList(declarationList) &&
    (declarationList.flags & ts.NodeFlags.Const) !== 0 &&
    ts.isVariableStatement(statement) &&
    ts.isSourceFile(statement.parent)
  );
}

function isAssignmentOperator(kind: ts.SyntaxKind): boolean {
  return (
    kind >= ts.SyntaxKind.FirstAssignment &&
    kind <= ts.SyntaxKind.LastAssignment
  );
}

function isReadOnlyUse(node: AccessExpression): boolean {
  let current: ts.Node = node;
  let parent: ts.Node | undefined = node.parent;

  while (parent !== undefined) {
    if (
      ts.isBinaryExpression(parent) &&
      parent.left === current &&
      isAssignmentOperator(parent.operatorToken.kind)
    ) {
      return false;
    }
    if (
      (ts.isPrefixUnaryExpression(parent) ||
        ts.isPostfixUnaryExpression(parent)) &&
      (parent.operator === ts.SyntaxKind.PlusPlusToken ||
        parent.operator === ts.SyntaxKind.MinusMinusToken)
    ) {
      return false;
    }
    if (ts.isDeleteExpression(parent) && parent.expression === current) {
      return false;
    }
    if (
      (ts.isForInStatement(parent) || ts.isForOfStatement(parent)) &&
      parent.initializer === current
    ) {
      return false;
    }
    if (ts.isFunctionLike(parent) || ts.isSourceFile(parent)) break;
    current = parent;
    parent = parent.parent;
  }
  return true;
}

function isAmbientDeclaration(declaration: ts.Declaration): boolean {
  let current: ts.Node | undefined = declaration;
  while (current !== undefined && !ts.isSourceFile(current)) {
    if (
      ts.canHaveModifiers(current) &&
      ts
        .getModifiers(current)
        ?.some((modifier) => modifier.kind === ts.SyntaxKind.DeclareKeyword) ===
        true
    ) {
      return true;
    }
    current = current.parent;
  }
  return false;
}

function isProcessModuleReference(node: ts.ImportEqualsDeclaration): boolean {
  return (
    ts.isExternalModuleReference(node.moduleReference) &&
    node.moduleReference.expression !== undefined &&
    isProcessModule(node.moduleReference.expression)
  );
}

function isNodeModuleReference(node: ts.ImportEqualsDeclaration): boolean {
  return (
    ts.isExternalModuleReference(node.moduleReference) &&
    node.moduleReference.expression !== undefined &&
    isNodeModule(node.moduleReference.expression)
  );
}

function isAmbientRequireCall(
  node: ts.CallExpression,
  isAmbientIdentifier: IsAmbientIdentifier,
): boolean {
  const callee = unwrapExpression(node.expression);
  return ts.isIdentifier(callee) && isAmbientIdentifier(callee, "require");
}

function isCommonJsModuleRequireCall(
  node: ts.CallExpression,
  isAmbientIdentifier: IsAmbientIdentifier,
): boolean {
  const callee = unwrapExpression(node.expression);
  if (!isAccessExpression(callee) || accessedName(callee) !== "require") {
    return false;
  }

  const target = accessTarget(callee);
  return (
    (ts.isIdentifier(target) && isAmbientIdentifier(target, "module")) ||
    (isAccessExpression(target) &&
      accessedName(target) === "module" &&
      isGlobalObject(accessTarget(target), isAmbientIdentifier))
  );
}

function isProcessGetBuiltinModuleCall(
  node: ts.CallExpression,
  isAmbientIdentifier: IsAmbientIdentifier,
): boolean {
  const callee = unwrapExpression(node.expression);
  return (
    isAccessExpression(callee) &&
    accessedName(callee) === "getBuiltinModule" &&
    isGlobalProcess(accessTarget(callee), isAmbientIdentifier) &&
    node.arguments[0] !== undefined &&
    isProcessModule(node.arguments[0])
  );
}

function isProcessGetBuiltinModuleAccess(
  node: AccessExpression,
  isAmbientIdentifier: IsAmbientIdentifier,
): boolean {
  return (
    accessedName(node) === "getBuiltinModule" &&
    isGlobalProcess(accessTarget(node), isAmbientIdentifier)
  );
}

function isExactDirectProcessMember(
  node: AccessExpression,
  isAmbientIdentifier: IsAmbientIdentifier,
): boolean {
  return (
    ts.isPropertyAccessExpression(node) &&
    node.questionDotToken === undefined &&
    ts.isIdentifier(node.expression) &&
    isAmbientIdentifier(node.expression, "process")
  );
}

function isExactDirectGlobalMember(
  node: AccessExpression,
  isAmbientIdentifier: IsAmbientIdentifier,
): boolean {
  return (
    ts.isPropertyAccessExpression(node) &&
    node.questionDotToken === undefined &&
    ts.isIdentifier(node.expression) &&
    isAmbientGlobalObjectIdentifier(node.expression, isAmbientIdentifier)
  );
}

function isGlobalProcessAccess(
  node: AccessExpression,
  isAmbientIdentifier: IsAmbientIdentifier,
): boolean {
  return (
    accessedName(node) === "process" &&
    isGlobalObject(accessTarget(node), isAmbientIdentifier)
  );
}

function isGlobalModuleLoaderAccess(
  node: AccessExpression,
  isAmbientIdentifier: IsAmbientIdentifier,
): boolean {
  const name = accessedName(node);
  return (
    (name === "module" || name === "require") &&
    isGlobalObject(accessTarget(node), isAmbientIdentifier)
  );
}

function isDynamicGlobalObjectAccess(
  node: AccessExpression,
  isAmbientIdentifier: IsAmbientIdentifier,
): boolean {
  return (
    ts.isElementAccessExpression(node) &&
    accessedName(node) === undefined &&
    isGlobalObject(accessTarget(node), isAmbientIdentifier)
  );
}

function isAmbientGlobalObjectIdentifier(
  node: ts.Identifier,
  isAmbientIdentifier: IsAmbientIdentifier,
): boolean {
  return (
    isAmbientIdentifier(node, "global") ||
    isAmbientIdentifier(node, "globalThis") ||
    isAmbientIdentifier(node, "self") ||
    isAmbientIdentifier(node, "window")
  );
}

function isNonReferenceName(node: ts.Identifier): boolean {
  if (ts.isShorthandPropertyAssignment(node.parent)) return false;
  return (node.parent as ts.NamedDeclaration).name === node;
}

function isErasedTypeNode(node: ts.Node): boolean {
  if (!ts.isTypeNode(node)) return false;
  if (!ts.isExpressionWithTypeArguments(node)) return true;

  const heritage = node.parent;
  return (
    ts.isHeritageClause(heritage) &&
    (heritage.token === ts.SyntaxKind.ImplementsKeyword ||
      ts.isInterfaceDeclaration(heritage.parent))
  );
}

export function inspectEnvironmentAccess(
  relativePath: string,
  source: string,
): Inspection {
  const extension = path.extname(relativePath);
  const scriptKind =
    extension === ".tsx"
      ? ts.ScriptKind.TSX
      : extension === ".jsx"
        ? ts.ScriptKind.JSX
        : extension === ".js" || extension === ".mjs" || extension === ".cjs"
          ? ts.ScriptKind.JS
          : ts.ScriptKind.TS;
  const rootName = `/__provena__/${relativePath}`;
  const parsedSourceFile = ts.createSourceFile(
    rootName,
    source,
    ts.ScriptTarget.Latest,
    true,
    scriptKind,
  );
  const compilerOptions: ts.CompilerOptions = {
    allowJs: true,
    noLib: true,
    noResolve: true,
    target: ts.ScriptTarget.Latest,
  };
  const host: ts.CompilerHost = {
    fileExists: (fileName) => fileName === rootName,
    getCanonicalFileName: (fileName) => fileName,
    getCurrentDirectory: () => "/",
    getDefaultLibFileName: () => "lib.d.ts",
    getDirectories: () => [],
    getNewLine: () => "\n",
    getSourceFile: (fileName) =>
      fileName === rootName ? parsedSourceFile : undefined,
    readFile: (fileName) => (fileName === rootName ? source : undefined),
    useCaseSensitiveFileNames: () => true,
    writeFile: () => undefined,
  };
  const program = ts.createProgram([rootName], compilerOptions, host);
  const sourceFile = program.getSourceFile(rootName) ?? parsedSourceFile;
  const checker = program.getTypeChecker();
  const allowedNames = expectedDirectReads.get(relativePath);
  const directReads: string[] = [];
  const violations: Violation[] = [];
  let inventoryReads = 0;
  let reviewedWholeEnvironmentReads = 0;

  const isAmbientIdentifier: IsAmbientIdentifier = (
    identifier,
    expectedName,
  ) => {
    if (identifier.text !== expectedName) return false;
    const symbol = ts.isShorthandPropertyAssignment(identifier.parent)
      ? checker.getShorthandAssignmentValueSymbol(identifier.parent)
      : checker.getSymbolAtLocation(identifier);
    const declarations = symbol?.declarations;
    return (
      declarations === undefined ||
      declarations.length === 0 ||
      declarations.every(
        (declaration) =>
          declaration.getSourceFile() !== sourceFile ||
          isAmbientDeclaration(declaration),
      )
    );
  };

  function add(node: ts.Node, message: string): void {
    violations.push(violation(relativePath, sourceFile, node, message));
  }

  function visit(node: ts.Node): void {
    if (isErasedTypeNode(node)) return;

    if (
      ts.isImportDeclaration(node) &&
      isProcessModule(node.moduleSpecifier) &&
      hasRuntimeImport(node)
    ) {
      add(
        node,
        "importing node:process is prohibited; use a reviewed config entry",
      );
      return;
    }

    if (
      ts.isImportDeclaration(node) &&
      isNodeVmModule(node.moduleSpecifier) &&
      hasRuntimeImport(node)
    ) {
      add(node, "importing dynamic code evaluation APIs is prohibited");
      return;
    }

    if (ts.isImportDeclaration(node) && importsCreateRequire(node)) {
      add(node, "importing a CommonJS module loader is prohibited");
      return;
    }

    if (
      ts.isExportDeclaration(node) &&
      node.moduleSpecifier !== undefined &&
      isProcessModule(node.moduleSpecifier) &&
      hasRuntimeExport(node)
    ) {
      add(
        node,
        "re-exporting node:process is prohibited; use a reviewed config entry",
      );
      return;
    }

    if (ts.isExportDeclaration(node) && exportsCreateRequire(node)) {
      add(node, "re-exporting a CommonJS module loader is prohibited");
      return;
    }

    if (
      ts.isExportDeclaration(node) &&
      node.moduleSpecifier !== undefined &&
      isNodeVmModule(node.moduleSpecifier) &&
      hasRuntimeExport(node)
    ) {
      add(node, "re-exporting dynamic code evaluation APIs is prohibited");
      return;
    }

    if (
      ts.isImportEqualsDeclaration(node) &&
      !node.isTypeOnly &&
      (isProcessModuleReference(node) ||
        isNodeModuleReference(node) ||
        (ts.isExternalModuleReference(node.moduleReference) &&
          node.moduleReference.expression !== undefined &&
          isNodeVmModule(node.moduleReference.expression)))
    ) {
      add(node, "importing a process-capable CommonJS module is prohibited");
      return;
    }

    if (
      ts.isCallExpression(node) &&
      node.expression.kind === ts.SyntaxKind.ImportKeyword
    ) {
      const moduleName = node.arguments[0];
      if (
        moduleName === undefined ||
        staticStringValue(moduleName) === undefined
      ) {
        add(
          node,
          "dynamic imports must use a statically reviewable module name",
        );
        return;
      }
      if (
        isProcessModule(moduleName) ||
        isNodeModule(moduleName) ||
        isNodeVmModule(moduleName)
      ) {
        add(node, "dynamically loading a process-capable module is prohibited");
        return;
      }
    }

    if (
      ts.isCallExpression(node) &&
      (isAmbientRequireCall(node, isAmbientIdentifier) ||
        isCommonJsModuleRequireCall(node, isAmbientIdentifier))
    ) {
      add(node, "CommonJS module loading is prohibited in reviewed source");
      return;
    }

    if (
      ts.isCallExpression(node) &&
      isProcessGetBuiltinModuleCall(node, isAmbientIdentifier)
    ) {
      add(
        node,
        "loading node:process is prohibited; use a reviewed config entry",
      );
      return;
    }

    if (
      ts.isVariableDeclaration(node) &&
      node.initializer !== undefined &&
      (isGlobalProcess(node.initializer, isAmbientIdentifier) ||
        isGlobalObject(node.initializer, isAmbientIdentifier))
    ) {
      add(node, "aliasing a process-capable global object is prohibited");
      return;
    }

    if (
      ts.isBinaryExpression(node) &&
      isAssignmentOperator(node.operatorToken.kind) &&
      (isGlobalProcess(node.right, isAmbientIdentifier) ||
        isGlobalObject(node.right, isAmbientIdentifier))
    ) {
      add(node, "aliasing a process-capable global object is prohibited");
      return;
    }

    if (
      isAccessExpression(node) &&
      isProcessEnvironment(accessTarget(node), isAmbientIdentifier)
    ) {
      const name = accessedName(node);
      if (name === undefined) {
        add(
          node,
          "dynamic process.env access is prohibited; use a literal reviewed key",
        );
      } else if (!isExactDirectEnvironmentRead(node, isAmbientIdentifier)) {
        add(
          node,
          `process.env.${name} must use exact direct-dot syntax in its reviewed bootstrap`,
        );
      } else if (allowedNames?.has(name) !== true) {
        add(
          node,
          `process.env.${name} is outside its reviewed bootstrap boundary`,
        );
      } else if (!isReadOnlyUse(node)) {
        add(node, `process.env.${name} must be read-only`);
      } else if (
        CONFIG_BOOTSTRAP_PATHS.has(relativePath) &&
        !isConfigBootstrapRead(node, name)
      ) {
        add(
          node,
          `process.env.${name} must initialize the matching property in the reviewed environment reader`,
        );
      } else {
        directReads.push(name);
      }
      return;
    }

    if (
      isAccessExpression(node) &&
      isGlobalProcess(accessTarget(node), isAmbientIdentifier) &&
      accessedName(node) === undefined
    ) {
      add(node, "computed access on the global process object is prohibited");
      return;
    }

    if (
      isAccessExpression(node) &&
      isProcessGetBuiltinModuleAccess(node, isAmbientIdentifier)
    ) {
      add(node, "accessing the node:process module loader is prohibited");
      return;
    }

    if (
      isAccessExpression(node) &&
      isDynamicGlobalObjectAccess(node, isAmbientIdentifier)
    ) {
      add(node, "computed access on a process-capable global is prohibited");
      return;
    }

    if (
      isAccessExpression(node) &&
      isGlobalProcessAccess(node, isAmbientIdentifier)
    ) {
      add(
        node,
        "global process access must use the canonical process identifier",
      );
      return;
    }

    if (
      isAccessExpression(node) &&
      isGlobalModuleLoaderAccess(node, isAmbientIdentifier)
    ) {
      add(node, "global CommonJS loader access is prohibited");
      return;
    }

    if (isAccessExpression(node) && isGlobalObject(node, isAmbientIdentifier)) {
      add(node, "aliasing a process-capable global object is prohibited");
      return;
    }

    if (
      isAccessExpression(node) &&
      isProcessEnvironment(node, isAmbientIdentifier)
    ) {
      if (
        relativePath === INVENTORY_PATH &&
        isObjectKeysInventoryUse(node, isAmbientIdentifier)
      ) {
        inventoryReads += 1;
      } else if (
        isReviewedWholeEnvironmentDefault(
          relativePath,
          node,
          isAmbientIdentifier,
        )
      ) {
        reviewedWholeEnvironmentReads += 1;
        return;
      } else {
        add(
          node,
          "whole-object process.env access is prohibited outside the name-only inventory",
        );
      }
      return;
    }

    if (
      isAccessExpression(node) &&
      isGlobalProcess(accessTarget(node), isAmbientIdentifier)
    ) {
      const name = accessedName(node);
      if (
        name !== undefined &&
        isExactDirectProcessMember(node, isAmbientIdentifier) &&
        ALLOWED_PROCESS_MEMBERS.get(relativePath)?.has(name) === true
      ) {
        return;
      }
      add(
        node,
        "global process member access is outside its reviewed allowlist",
      );
      return;
    }

    if (
      isAccessExpression(node) &&
      isGlobalObject(accessTarget(node), isAmbientIdentifier)
    ) {
      const name = accessedName(node);
      if (
        name !== undefined &&
        isExactDirectGlobalMember(node, isAmbientIdentifier) &&
        ALLOWED_GLOBAL_MEMBERS.get(relativePath)?.has(name) === true
      ) {
        return;
      }
      add(
        node,
        "global object member access is outside its reviewed allowlist",
      );
      return;
    }

    if (
      ts.isCallExpression(node) &&
      node.arguments.some(
        (argument) =>
          isGlobalProcess(argument, isAmbientIdentifier) ||
          isGlobalObject(argument, isAmbientIdentifier),
      )
    ) {
      add(node, "passing a process-capable global object is prohibited");
      return;
    }

    if (
      ts.isIdentifier(node) &&
      !isNonReferenceName(node) &&
      isAmbientIdentifier(node, "process")
    ) {
      add(node, "bare global process access is prohibited");
      return;
    }

    if (
      ts.isIdentifier(node) &&
      !isNonReferenceName(node) &&
      (isAmbientIdentifier(node, "require") ||
        isAmbientIdentifier(node, "module"))
    ) {
      add(node, "ambient CommonJS loader capability is prohibited");
      return;
    }

    if (
      ts.isIdentifier(node) &&
      !isNonReferenceName(node) &&
      isAmbientGlobalObjectIdentifier(node, isAmbientIdentifier)
    ) {
      add(node, "bare process-capable global access is prohibited");
      return;
    }

    if (
      ts.isIdentifier(node) &&
      !isNonReferenceName(node) &&
      (isAmbientIdentifier(node, "eval") ||
        isAmbientIdentifier(node, "Function"))
    ) {
      add(node, "dynamic code evaluation capability is prohibited");
      return;
    }

    ts.forEachChild(node, visit);
  }

  visit(sourceFile);
  return {
    directReads,
    inventoryReads,
    reviewedWholeEnvironmentReads,
    violations,
  };
}

function verifyRuleFixtures(): number {
  const allowedFixtures = [
    {
      path: "apps/workflows/testkit/verify-enrichment-integration.ts",
      source:
        'const stop = () => {}; process.once("SIGTERM", stop); process.removeListener("SIGTERM", stop);',
    },
    {
      path: "scripts/providers/crustdata-probe-cases.ts",
      source:
        'globalThis.fetch = async () => { throw new Error("Network forbidden"); };',
    },
    {
      path: "packages/config/src/crust-probe.ts",
      source:
        "const environment = { CRUSTDATA_API_KEY: process.env.CRUSTDATA_API_KEY };",
    },
    {
      path: "packages/config/src/exa-probe.ts",
      source: "const environment = { EXA_API_KEY: process.env.EXA_API_KEY };",
    },
    {
      path: "scripts/providers/crustdata-probe.ts",
      source:
        "const args = process.argv; const input = process.stdin; process.stdout.write(args.join()); process.exitCode = 0;",
    },
    {
      path: "scripts/providers/crustdata-probe.test.ts",
      source: "const executable = process.execPath;",
    },
    {
      path: "apps/web/playwright.shared.ts",
      source: "const ci = process.env.CI;",
    },
    {
      path: "packages/config/src/web-server.ts",
      source: "const environment = { DATABASE_URL: process.env.DATABASE_URL };",
    },
    {
      path: "packages/config/src/web-readiness.ts",
      source:
        "function readEnvironment() { return { DATABASE_URL: process.env.DATABASE_URL }; }",
    },
    {
      path: "packages/domain/src/shadowed.ts",
      source:
        "function read(process: { env: { KEY: string } }) { return process.env.KEY; }",
    },
    {
      path: "packages/domain/src/shadowed.ts",
      source:
        'const require = (_name: string) => ({ env: {} }); require("node:process");',
    },
    {
      path: "packages/domain/src/shadowed.ts",
      source:
        'function load(module: { require(name: string): unknown }) { return module.require("node:process"); }',
    },
    {
      path: "packages/domain/src/shadowed.ts",
      source:
        "function read(Object: { keys(value: object): string[] }, process: { env: object }) { return Object.keys(process.env); }",
    },
    {
      path: "packages/domain/src/shadowed.ts",
      source:
        "function read(globalThis: { process: { env: { KEY: string } } }) { return globalThis.process.env.KEY; }",
    },
    {
      path: "packages/domain/src/text.ts",
      source:
        '// process.env.DATABASE_URL\nconst text = "process.env.DATABASE_URL";',
    },
    {
      path: "packages/domain/src/types.ts",
      source:
        'import type runtimeProcess = require("node:process"); export type RuntimeProcess = typeof runtimeProcess;',
    },
    {
      path: "packages/domain/src/modules.ts",
      source:
        'import { builtinModules, type Module } from "node:module"; void builtinModules; type RuntimeModule = Module;',
    },
    {
      path: "scripts/architecture/verify-boundaries.ts",
      source:
        "const directory = process.cwd(); process.chdir(directory); process.exitCode = 1;",
    },
    {
      path: "scripts/database/create-migration.ts",
      source:
        "const arguments_ = process.argv; const executable = process.execPath; process.exitCode = arguments_.length + executable.length;",
    },
    {
      path: "scripts/database/local-supabase-lock.test.ts",
      source: "const executable = process.execPath; void executable;",
    },
    {
      path: "scripts/database/local-supabase-cli.ts",
      source:
        "const argument = process.argv[1]; process.exitCode = argument?.length ?? 0;",
    },
    {
      path: "scripts/database/verify-drift.ts",
      source:
        "const argument = process.argv[1]; process.exitCode = argument?.length ?? 0;",
    },
    {
      path: "scripts/database/verify-migration-writers.ts",
      source:
        "const argument = process.argv[1]; process.exitCode = argument?.length ?? 0;",
    },
    {
      path: "scripts/database/verify-outbox-event-producers.ts",
      source:
        "const argument = process.argv[1]; process.exitCode = argument?.length ?? 0;",
    },
    {
      path: "scripts/database/verify-schema-revision.ts",
      source:
        "const argument = process.argv[1]; process.exitCode = argument?.length ?? 0;",
    },
    {
      path: "scripts/local/health.ts",
      source:
        "const argument = process.argv[1]; process.exitCode = argument?.length ?? 0;",
    },
    {
      path: "scripts/local/setup.ts",
      source:
        "const argument = process.argv[1]; process.exitCode = argument?.length ?? 0;",
    },
    {
      path: "scripts/members/local-members.ts",
      source:
        "const uid = process.getuid?.(); const temporary = process.pid; const input = process.stdin; const output = process.stdout; const argument = process.argv[1]; process.exitCode = argument?.length ?? uid ?? temporary + input.readableLength + output.writableLength;",
    },
    {
      path: LOCAL_SUPABASE_ENVIRONMENT_PATH,
      source:
        "export function localSupabaseEnvironment(options = {}, inheritedEnvironment: NodeJS.ProcessEnv = process.env) { return { ...inheritedEnvironment }; }",
    },
    {
      path: PROVIDER_FREE_TEST_ENVIRONMENT_PATH,
      source:
        "export function providerFreeTestEnvironment(inheritedEnvironment: NodeJS.ProcessEnv = process.env) { return { ...inheritedEnvironment }; }",
    },
    {
      path: "packages/config/src/internal/web-public-env.ts",
      source: 'const value = globalThis.atob("c2FmZQ==");',
    },
    {
      path: "apps/web/e2e/app.spec.ts",
      source:
        'window.localStorage.setItem("key", "value"); window.getComputedStyle(document.body);',
    },
    {
      path: "apps/web/e2e/campaign-control-worker-fixture.ts",
      source: "const root = process.cwd();",
    },
    {
      path: "apps/workflows/testkit/sending-campaign-browser-worker.ts",
      source:
        'const entry = process.argv[1]; process.on("message", () => process.send?.({ ok: true })); process.once("SIGTERM", () => process.exit(1));',
    },
    {
      path: "apps/workflows/testkit/sourcing-run-browser-fixture.ts",
      source:
        'process.once("message", () => process.send?.({ ok: true }, () => process.exit(0)));',
    },
    {
      path: "apps/workflows/testkit/sourcing-activation-browser-worker.ts",
      source:
        'process.once("message", () => process.send?.({ ok: true }, () => process.exit(0)));',
    },
    {
      path: "apps/web/src/features/outreach/components/members-refresher.tsx",
      source:
        "window.getComputedStyle(document.body); const timer = window.setInterval(() => {}, 20000); window.clearInterval(timer);",
    },
    {
      path: "packages/domain/src/types.ts",
      source:
        "export type RuntimeProcess = typeof process; export type Root = typeof globalThis; export type Callback = Function;",
    },
    {
      path: "packages/domain/src/shadowed.ts",
      source:
        'function run(eval: (source: string) => string, Function: (source: string) => string) { return [eval("safe"), Function("safe")]; }',
    },
    {
      path: "apps/web/e2e/publish-candidates.spec.ts",
      source:
        "window.publishHarness.releaseRead(); window.publishHarness.requests();",
    },
    {
      path: "apps/web/e2e/publish-harness/main.tsx",
      source:
        "const query = window.location.search; window.publishHarness = { requests: () => [] };",
    },
  ] as const;

  for (const fixture of allowedFixtures) {
    const inspection = inspectEnvironmentAccess(fixture.path, fixture.source);
    assert.equal(
      inspection.violations.length,
      0,
      `valid source unexpectedly failed: ${fixture.source}`,
    );
  }

  const inventory = inspectEnvironmentAccess(
    INVENTORY_PATH,
    "export function configuredEnvironmentNames() { return Object.keys(process.env); }",
  );
  assert.equal(inventory.violations.length, 0);
  assert.equal(inventory.inventoryReads, 1);

  const localSupabaseEnvironment = inspectEnvironmentAccess(
    LOCAL_SUPABASE_ENVIRONMENT_PATH,
    "export function localSupabaseEnvironment(options = {}, inheritedEnvironment: NodeJS.ProcessEnv = process.env) { return { ...inheritedEnvironment }; }",
  );
  assert.equal(localSupabaseEnvironment.violations.length, 0);
  assert.equal(localSupabaseEnvironment.reviewedWholeEnvironmentReads, 1);

  const forbiddenFixtures: readonly RuleFixture[] = [
    {
      path: "apps/web/src/features/outreach/components/unreviewed-refresher.tsx",
      source: "window.getComputedStyle(document.body);",
    },
    {
      path: "apps/web/src/features/outreach/components/unreviewed-refresher.tsx",
      source: "window.setInterval(() => {}, 20000);",
    },
    {
      path: "apps/web/src/features/outreach/components/unreviewed-refresher.tsx",
      source: "window.clearInterval(1);",
    },
    {
      path: "apps/web/src/features/outreach/components/members-refresher.tsx",
      source: 'window.fetch("https://example.test");',
    },
    {
      path: "apps/web/src/features/outreach/components/members-refresher.tsx",
      source: "const root = window; root.getComputedStyle(document.body);",
    },
    {
      path: "apps/web/src/features/outreach/components/members-refresher.tsx",
      source: "window.process.env;",
    },
    {
      path: "scripts/providers/unreviewed-probe-cases.ts",
      source:
        'globalThis.fetch = async () => { throw new Error("Network forbidden"); };',
    },
    {
      path: "scripts/providers/crustdata-probe-cases.ts",
      source: "const timer = globalThis.setTimeout;",
    },
    {
      path: "scripts/providers/crustdata-probe-cases.ts",
      source: "const secret = globalThis.process.env.CRUSTDATA_API_KEY;",
    },
    {
      path: "packages/config/src/crust-probe.ts",
      source: "const key = process.env.DATABASE_URL;",
    },
    {
      path: "packages/config/src/exa-probe.ts",
      source: "const key = process.env.DATABASE_URL;",
    },
    {
      path: "scripts/providers/crustdata-probe.ts",
      source: "const key = process.env.CRUSTDATA_API_KEY;",
    },
    {
      path: "scripts/providers/crustdata-probe.test.ts",
      source: "const env = process.env;",
    },
    {
      path: "scripts/providers/unreviewed-probe.test.ts",
      source: "const executable = process.execPath;",
    },
    {
      path: "apps/workflows/testkit/unreviewed-integration.ts",
      source: 'process.once("SIGTERM", () => {});',
    },
    ...[
      "apps/web/e2e/campaign-control-worker-fixture.ts",
      "apps/workflows/testkit/sending-campaign-browser-worker.ts",
      "apps/workflows/testkit/sourcing-run-browser-fixture.ts",
      "apps/workflows/testkit/sourcing-activation-browser-worker.ts",
    ].flatMap((path) =>
      [
        "const environment = process.env;",
        "const secret = process.env.INSTANTLY_API_KEY;",
        "const executable = process.execPath;",
      ].map((source) => ({ path, source })),
    ),
    {
      path: "apps/workflows/testkit/verify-enrichment-integration.ts",
      source: "const environment = process.env;",
    },
    {
      path: "apps/workflows/testkit/verify-enrichment-integration.ts",
      source: "const arguments_ = process.argv;",
    },
    {
      path: "scripts/providers/unreviewed.mjs",
      source: "const secret = process.env.INSTANTLY_API_KEY;",
    },
    { source: "const secret = process.env.DATABASE_URL;" },
    { source: 'const secret = process.env["DATABASE_URL"];' },
    { source: 'const secret = process["env"].DATABASE_URL;' },
    { source: 'const secret = process["e" + "nv"].DATABASE_URL;' },
    { source: "const secret = process?.env?.DATABASE_URL;" },
    { source: "const secret = globalThis.process.env.DATABASE_URL;" },
    { source: "const secret = global.process.env.DATABASE_URL;" },
    { source: "const environment = process.env;" },
    {
      path: LOCAL_SUPABASE_ENVIRONMENT_PATH,
      source: "const environment = { ...process.env };",
    },
    {
      path: LOCAL_SUPABASE_ENVIRONMENT_PATH,
      source:
        "function wrongFunction(options = {}, inheritedEnvironment: NodeJS.ProcessEnv = process.env) { return inheritedEnvironment; }",
    },
    {
      path: LOCAL_SUPABASE_ENVIRONMENT_PATH,
      source:
        "function localSupabaseEnvironment(options = {}, wrongName: NodeJS.ProcessEnv = process.env) { return wrongName; }",
    },
    {
      path: "scripts/database/other.ts",
      source:
        "export function localSupabaseEnvironment(options = {}, inheritedEnvironment: NodeJS.ProcessEnv = process.env) { return inheritedEnvironment; }",
    },
    {
      path: LOCAL_SUPABASE_ENVIRONMENT_PATH,
      source:
        "function outer() { function localSupabaseEnvironment(options = {}, inheritedEnvironment: NodeJS.ProcessEnv = process.env) { return inheritedEnvironment; } return localSupabaseEnvironment; }",
    },
    {
      path: LOCAL_SUPABASE_ENVIRONMENT_PATH,
      source:
        "export const localSupabaseEnvironment = (options = {}, inheritedEnvironment: NodeJS.ProcessEnv = process.env) => inheritedEnvironment;",
    },
    { source: "const { env } = process;" },
    { source: "const runtimeProcess = process;" },
    { source: "const runtimeProcess = flag ? process : fallback;" },
    { source: "const getRuntimeProcess = () => process;" },
    {
      source:
        "function read(runtimeProcess = process) { return runtimeProcess; }",
    },
    { source: "const wrapped = { runtimeProcess: process };" },
    { source: "const wrapped = { process };" },
    { source: "const wrapped = [process];" },
    { source: "const runtimeProcess = (0, process);" },
    { source: "const root = globalThis; root.process.env.DATABASE_URL;" },
    {
      source:
        'import runtimeProcess from "node:process"; runtimeProcess.env.DATABASE_URL;',
    },
    { source: 'import { env } from "node:process"; env.DATABASE_URL;' },
    { source: 'import runtimeProcess = require("node:process");' },
    { source: 'export { env } from "node:process";' },
    { source: 'export * from "node:process";' },
    { source: 'const runtimeProcess = require("node:process");' },
    { source: 'const runtimeProcess = (require)("node:process");' },
    { source: 'const runtimeProcess = require("node:" + "process");' },
    {
      source:
        'const load = require; const runtimeProcess = load("node:process");',
    },
    {
      source: 'const runtimeProcess = require.call(undefined, "node:process");',
    },
    { source: 'const runtimeProcess = await import("node:process");' },
    { source: "const runtimeProcess = await import(moduleName);" },
    {
      source:
        'import { createRequire } from "node:module"; const runtimeProcess = createRequire(import.meta.url)("node:process");',
    },
    {
      source:
        'import { Module } from "node:module"; const runtimeProcess = Module._load("node:process");',
    },
    { source: 'export { Module } from "node:module";' },
    { source: 'const runtimeProcess = module.require("node:process");' },
    {
      source:
        'const runtimeProcess = module.constructor._load("node:process");',
    },
    { source: 'const runtimeProcess = globalThis.require("node:process");' },
    {
      source:
        "const root = globalThis.valueOf() as typeof globalThis; const secret = root.process.env.DATABASE_URL;",
    },
    {
      source:
        'const runtimeProcess = globalThis.eval("process") as NodeJS.Process;',
    },
    { source: 'const runtimeProcess = (0, eval)("process");' },
    { source: 'const runtimeProcess = Function("return process")();' },
    {
      source:
        'const runtimeProcess = globalThis.constructor.constructor("return process")();',
    },
    {
      source:
        'import { runInThisContext } from "node:vm"; const runtimeProcess = runInThisContext("process");',
    },
    { source: 'export * from "node:vm";' },
    { source: 'const vm = await import("node:vm");' },
    {
      source:
        'const runtimeProcess = process.getBuiltinModule("node:process");',
    },
    { source: "const loadBuiltinModule = process.getBuiltinModule;" },
    {
      source:
        "const secret = (process.report.getReport() as { environmentVariables: Record<string, string> }).environmentVariables.DATABASE_URL;",
    },
    {
      source:
        "const runtimeProcess = process.valueOf() as NodeJS.Process; const secret = runtimeProcess.env.DATABASE_URL;",
    },
    { source: "const version = process.version;" },
    {
      source:
        "export {}; declare const process: NodeJS.Process; const secret = process.env.DATABASE_URL;",
    },
    {
      source:
        'export {}; declare const require: (name: string) => unknown; const runtimeProcess = require("node:process");',
    },
    { source: 'const environment = Reflect.get(process, "env");' },
    {
      path: "apps/web/playwright.shared.ts",
      source: 'process.env.CI = "true";',
    },
    {
      path: "apps/web/playwright.shared.ts",
      source: '(process.env.CI) = "true";',
    },
    {
      path: "apps/web/playwright.shared.ts",
      source: "delete process.env.CI;",
    },
    {
      path: "packages/config/src/web-server.ts",
      source: "console.log(process.env.DATABASE_URL);",
    },
    {
      path: "packages/config/src/web-server.ts",
      source: "const environment = { WRONG_NAME: process.env.DATABASE_URL };",
    },
    {
      path: INVENTORY_PATH,
      source: "function wrongFunction() { return Object.keys(process.env); }",
    },
    {
      path: INVENTORY_PATH,
      source:
        "function configuredEnvironmentNames(Object: { keys(value: object): string[] }) { return Object.keys(process.env); }",
    },
    {
      path: INVENTORY_PATH,
      source:
        'function configuredEnvironmentNames() { return Object.keys(process["env"]); }',
    },
    {
      path: INVENTORY_PATH,
      source:
        "function configuredEnvironmentNames() { return Object.keys(globalThis.process.env); }",
    },
    ...[
      "apps/web/e2e/publish-candidates.spec.ts",
      "apps/web/e2e/publish-harness/main.tsx",
    ].flatMap((path) =>
      [
        'window.fetch("https://synthetic.example.invalid");',
        "window.process.cwd();",
        "const key = process.env.INSTANTLY_API_KEY;",
        "const root = window; root.publishHarness.requests();",
      ].map((source) => ({ path, source })),
    ),
    {
      path: "apps/web/e2e/publish-candidates-helper.ts",
      source: "window.publishHarness.requests();",
    },
    {
      path: "apps/web/e2e/publish-harness/neighbor.tsx",
      source: "window.publishHarness.requests();",
    },
    {
      path: "apps/web/e2e/publish-candidates.spec.ts",
      source: "const query = window.location.search;",
    },
  ];

  for (const fixture of forbiddenFixtures) {
    const inspection = inspectEnvironmentAccess(
      fixture.path ?? "packages/domain/src/forbidden.ts",
      fixture.source,
    );
    assert.ok(
      inspection.violations.length > 0,
      `environment escape unexpectedly passed: ${fixture.source}`,
    );
  }

  return allowedFixtures.length + forbiddenFixtures.length + 1;
}

async function sourceFiles(directory: string): Promise<string[]> {
  const entries = await readdir(directory, { withFileTypes: true });
  const files: string[] = [];

  for (const entry of entries) {
    const absolutePath = path.join(directory, entry.name);
    const relativeSegments = absolutePath.split(path.sep);
    if (entry.isDirectory()) {
      if (
        IGNORED_DIRECTORIES.has(entry.name) ||
        relativeSegments.slice(-2).join("/") === "src/generated"
      ) {
        continue;
      }
      files.push(...(await sourceFiles(absolutePath)));
      continue;
    }

    if (SOURCE_EXTENSIONS.has(path.extname(entry.name))) {
      files.push(absolutePath);
    }
  }

  return files;
}

function manifestViolations(
  inspections: ReadonlyMap<string, Inspection>,
): Violation[] {
  const violations: Violation[] = [];

  for (const [file, expected] of expectedDirectReads) {
    const inspection = inspections.get(file);
    const counts = new Map<string, number>();
    for (const name of inspection?.directReads ?? []) {
      counts.set(name, (counts.get(name) ?? 0) + 1);
    }

    for (const name of expected) {
      const count = counts.get(name) ?? 0;
      if (count !== 1) {
        violations.push({
          file,
          line: 1,
          message: `expected exactly one direct process.env.${name} read, found ${count}`,
        });
      }
    }
  }

  const inventoryCount = inspections.get(INVENTORY_PATH)?.inventoryReads ?? 0;
  if (inventoryCount !== 1) {
    violations.push({
      file: INVENTORY_PATH,
      line: 1,
      message: `expected exactly one name-only process.env inventory read, found ${inventoryCount}`,
    });
  }

  for (const file of REVIEWED_WHOLE_ENVIRONMENT_DEFAULTS.keys()) {
    const reviewedWholeEnvironmentCount =
      inspections.get(file)?.reviewedWholeEnvironmentReads ?? 0;
    if (reviewedWholeEnvironmentCount !== 1) {
      violations.push({
        file,
        line: 1,
        message: `expected exactly one reviewed whole-process environment read, found ${reviewedWholeEnvironmentCount}`,
      });
    }
  }

  return violations;
}

async function main(): Promise<void> {
  const fixtureCount = verifyRuleFixtures();

  const repositoryRoot = process.cwd();
  const files = (await sourceFiles(repositoryRoot)).sort();
  const inspections = new Map<string, Inspection>();

  await Promise.all(
    files.map(async (absolutePath) => {
      const relativePath = path
        .relative(repositoryRoot, absolutePath)
        .split(path.sep)
        .join("/");
      const source = await readFile(absolutePath, "utf8");
      inspections.set(
        relativePath,
        inspectEnvironmentAccess(relativePath, source),
      );
    }),
  );

  const violations = [
    ...[...inspections.values()].flatMap((inspection) => inspection.violations),
    ...manifestViolations(inspections),
  ];

  if (violations.length > 0) {
    for (const issue of violations) {
      console.error(`${issue.file}:${issue.line} ${issue.message}`);
    }
    process.exitCode = 1;
    return;
  }

  console.log(
    `Environment access verified across ${files.length} source files and ${fixtureCount} rule fixtures.`,
  );
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
