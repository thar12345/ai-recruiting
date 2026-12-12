import { createBrowserSuite } from "./playwright.shared";

const baseURL = "http://127.0.0.1:3102";

/**
 * The Company and Settings Slack cards plus Triage delivery state with the
 * client-approval and Triage gates open. Gates belong to the server, so
 * this cannot share a server with the production suite, which proves the
 * gate-off boundary in `company-slack-channel-gate-off.spec.ts`. It reuses
 * the Triage suites' port once they have stopped, so no new origin is
 * admitted, and starts the build `test:e2e` already made: run
 * `pnpm --workspace-root run build:test` first when invoking it alone.
 * createBrowserSuite blanks every provider key first; the two Slack secrets
 * are local placeholders. The phase-1 journey executes source worker factories
 * with injected provider fakes; no worker service or Slack transport runs.
 */
export default createBrowserSuite({
  baseURL,
  command: "pnpm exec next start --hostname 127.0.0.1 --port 3102",
  environment: {
    HEYREACH_MANUAL_REPLY_ENABLED: "",
    SLACK_BOT_TOKEN: "fake-local-only",
    SLACK_CLIENT_APPROVAL_ENABLED: "1",
    SLACK_SIGNING_SECRET: "fake-local-only",
    TRIAGE_INBOX_ENABLED: "1",
    TRIAGE_REPLY_SEND_ENABLED: "1",
  },
  readinessPath: "/api/health",
  reportName: "slack",
  testMatch: [
    "**/company-slack-channel.spec.ts",
    "**/slack-submission-delivery.spec.ts",
    "**/slack-phase1-journey.spec.ts",
    "**/slack-phase2-journey.spec.ts",
    "**/slack-phase3-journey.spec.ts",
    "**/slack-tasks.spec.ts",
    "**/booking-sync-tasks.spec.ts",
  ],
});
